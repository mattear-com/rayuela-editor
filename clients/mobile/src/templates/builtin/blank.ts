// Blank Template - Minimal structure to start from scratch
import { ProjectTemplate } from '../types'
import { generateId } from '../../stores/editor'

export const createBlankTemplate = (): ProjectTemplate => ({
    id: 'blank-001',
    slug: 'blank',
    icon: '📄',
    category: null, // No category - appears in all
    i18n: {
        es: {
            name: 'Proyecto en Blanco',
            description: 'Lienzo limpio para crear tu propia estructura'
        },
        en: {
            name: 'Blank Project',
            description: 'Clean canvas to create your own structure'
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
                    { type: 'document', id: generateId(), title: 'Untitled', documentId: generateId(), children: [] },
                ]
            },
            { type: 'folder', id: generateId(), name: 'Notes', documentId: generateId(), children: [], expanded: false },
            { type: 'folder', id: generateId(), name: 'Research', documentId: generateId(), children: [], expanded: false },
            { type: 'folder', id: generateId(), name: 'Trash', documentId: generateId(), children: [], expanded: false },
        ],
    },
    tags: ['blank', 'empty', 'custom', 'free']
})
