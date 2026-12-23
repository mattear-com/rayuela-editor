// Screenplay Template - Professional structure for screenwriting
import { ProjectTemplate } from '../types'
import { generateId } from '../../stores/editor'

export const createScreenplayTemplate = (): ProjectTemplate => ({
    id: 'screenplay-001',
    slug: 'screenplay',
    icon: '🎬',
    category: 'screenwriting',
    i18n: {
        es: {
            name: 'Guión Cinematográfico',
            description: 'Estructura de 3 actos con beat sheet y escenas'
        },
        en: {
            name: 'Screenplay',
            description: '3-act structure with beat sheet and scenes'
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
                name: 'Screenplay',
                documentId: generateId(),
                expanded: true,
                children: [
                    { type: 'document', id: generateId(), title: 'TEASER / COLD OPEN', documentId: generateId(), children: [] },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: 'ACT ONE - Setup',
                        documentId: generateId(),
                        expanded: true,
                        children: [
                            { type: 'document', id: generateId(), title: 'Scene 1 - Opening Image', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Scene 2 - Theme Stated', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Scene 3 - Catalyst', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Scene 4 - Break into Two', documentId: generateId(), children: [] },
                        ]
                    },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: 'ACT TWO - Confrontation',
                        documentId: generateId(),
                        expanded: false,
                        children: [
                            { type: 'document', id: generateId(), title: 'Scene 5 - B Story', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Scene 6 - Fun & Games', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Scene 7 - Midpoint', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Scene 8 - Bad Guys Close In', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Scene 9 - All Is Lost', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Scene 10 - Dark Night of Soul', documentId: generateId(), children: [] },
                        ]
                    },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: 'ACT THREE - Resolution',
                        documentId: generateId(),
                        expanded: false,
                        children: [
                            { type: 'document', id: generateId(), title: 'Scene 11 - Break into Three', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Scene 12 - Finale', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Scene 13 - Final Image', documentId: generateId(), children: [] },
                        ]
                    },
                ]
            },
            {
                type: 'folder',
                id: generateId(),
                name: 'Development',
                documentId: generateId(),
                expanded: false,
                children: [
                    { type: 'document', id: generateId(), title: 'Logline', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'One Pager', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Treatment', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Beat Sheet (Save the Cat)', documentId: generateId(), children: [] },
                ]
            },
            {
                type: 'folder',
                id: generateId(),
                name: 'Production Notes',
                documentId: generateId(),
                expanded: false,
                children: [
                    { type: 'document', id: generateId(), title: 'Location Breakdown', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Shot Ideas', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Dialogue Notes', documentId: generateId(), children: [] },
                ]
            },
            { type: 'folder', id: generateId(), name: 'Research', documentId: generateId(), children: [], expanded: false },
            { type: 'folder', id: generateId(), name: 'Trash', documentId: generateId(), children: [], expanded: false },
        ],
    },
    defaultMetadata: {
        genre: 'Screenplay',
    },
    tags: ['screenplay', 'film', 'movie', 'script', 'save the cat']
})
