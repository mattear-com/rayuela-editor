// Novel Template - Epic structure for long novels
import { ProjectTemplate } from '../types'
import { generateId } from '../../stores/editor'

export const createNovelTemplate = (): ProjectTemplate => ({
    id: 'novel-001',
    slug: 'novel',
    icon: '📚',
    category: 'fiction',
    i18n: {
        es: {
            name: 'Novela',
            description: 'Estructura épica con partes, capítulos y notas del autor'
        },
        en: {
            name: 'Novel',
            description: 'Epic structure with parts, chapters and author notes'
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
                    { type: 'document', id: generateId(), title: 'Prologue', documentId: generateId(), children: [] },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: 'Part I - The Beginning',
                        documentId: generateId(),
                        expanded: true,
                        children: [
                            { type: 'document', id: generateId(), title: 'Chapter 1 - The Awakening', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Chapter 2', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Chapter 3', documentId: generateId(), children: [] },
                        ]
                    },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: 'Part II - The Conflict',
                        documentId: generateId(),
                        expanded: false,
                        children: [
                            { type: 'document', id: generateId(), title: 'Chapter 4', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Chapter 5', documentId: generateId(), children: [] },
                        ]
                    },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: 'Part III - The Resolution',
                        documentId: generateId(),
                        expanded: false,
                        children: [
                            { type: 'document', id: generateId(), title: 'Chapter 6', documentId: generateId(), children: [] },
                        ]
                    },
                    { type: 'document', id: generateId(), title: 'Epilogue', documentId: generateId(), children: [] },
                ]
            },
            {
                type: 'folder',
                id: generateId(),
                name: 'Worldbuilding',
                documentId: generateId(),
                expanded: false,
                children: [
                    { type: 'document', id: generateId(), title: 'Timeline', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'World Map', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Magic / Technology System', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Culture & Society', documentId: generateId(), children: [] },
                ]
            },
            {
                type: 'folder',
                id: generateId(),
                name: 'Plot Notes',
                documentId: generateId(),
                expanded: false,
                children: [
                    { type: 'document', id: generateId(), title: 'Synopsis', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Story Arcs', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Turning Points', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Subplots', documentId: generateId(), children: [] },
                ]
            },
            { type: 'folder', id: generateId(), name: 'Research', documentId: generateId(), children: [], expanded: false },
            { type: 'folder', id: generateId(), name: 'Trash', documentId: generateId(), children: [], expanded: false },
        ],
    },
    defaultMetadata: {
        genre: 'Fiction',
    },
    tags: ['fiction', 'novel', 'chapters', 'parts', 'epic']
})
