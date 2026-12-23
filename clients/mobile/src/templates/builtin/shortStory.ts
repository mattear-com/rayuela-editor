// Short Story Template - Compact structure for short fiction
import { ProjectTemplate } from '../types'
import { generateId } from '../../stores/editor'

export const createShortStoryTemplate = (): ProjectTemplate => ({
    id: 'shortstory-001',
    slug: 'shortStory',
    icon: '📖',
    category: 'fiction',
    i18n: {
        es: {
            name: 'Cuento / Relato',
            description: 'Estructura ágil para narrativa breve con variantes'
        },
        en: {
            name: 'Short Story',
            description: 'Agile structure for short fiction with variants'
        }
    },
    binder: {
        type: 'folder',
        id: generateId(),
        name: 'Binder',
        expanded: true,
        children: [
            {
                type: 'folder',
                id: generateId(),
                name: 'Manuscript',
                documentId: generateId(),
                expanded: true,
                children: [
                    { type: 'document', id: generateId(), title: 'Opening Scene - The Hook', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Rising Action', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Climax', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Resolution', documentId: generateId(), children: [] },
                ]
            },
            {
                type: 'folder',
                id: generateId(),
                name: 'Drafts & Variants',
                documentId: generateId(),
                expanded: false,
                children: [
                    { type: 'document', id: generateId(), title: 'Alternate Ending A', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Alternate Ending B', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Cut Scenes', documentId: generateId(), children: [] },
                ]
            },
            {
                type: 'folder',
                id: generateId(),
                name: 'Story Bible',
                documentId: generateId(),
                expanded: false,
                children: [
                    { type: 'document', id: generateId(), title: 'One-Line Premise', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Central Theme', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Tone & Atmosphere', documentId: generateId(), children: [] },
                ]
            },
            { type: 'folder', id: generateId(), name: 'Research', documentId: generateId(), children: [], expanded: false },
            { type: 'folder', id: generateId(), name: 'Trash', documentId: generateId(), children: [], expanded: false },
        ],
    },
    defaultMetadata: {
        genre: 'Short Fiction',
    },
    tags: ['fiction', 'short', 'story', 'flash']
})
