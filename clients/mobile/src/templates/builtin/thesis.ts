// Thesis Template - Complete academic structure
import { ProjectTemplate } from '../types'
import { generateId } from '../../stores/editor'

export const createThesisTemplate = (): ProjectTemplate => ({
    id: 'thesis-001',
    slug: 'thesis',
    icon: '🎓',
    category: 'academic',
    i18n: {
        es: {
            name: 'Tesis / Paper Académico',
            description: 'Estructura científica con revisión de literatura y anexos'
        },
        en: {
            name: 'Thesis / Academic Paper',
            description: 'Scientific structure with literature review and appendices'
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
                    {
                        type: 'folder',
                        id: generateId(),
                        name: 'Front Matter',
                        documentId: generateId(),
                        expanded: false,
                        children: [
                            { type: 'document', id: generateId(), title: 'Title Page', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Abstract', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Acknowledgements', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Table of Contents', documentId: generateId(), children: [] },
                        ]
                    },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: '1. Introduction',
                        documentId: generateId(),
                        expanded: true,
                        children: [
                            { type: 'document', id: generateId(), title: '1.1 Background & Context', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: '1.2 Problem Statement', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: '1.3 Research Questions', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: '1.4 Objectives & Scope', documentId: generateId(), children: [] },
                        ]
                    },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: '2. Literature Review',
                        documentId: generateId(),
                        expanded: false,
                        children: [
                            { type: 'document', id: generateId(), title: '2.1 Theoretical Framework', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: '2.2 Previous Studies', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: '2.3 Research Gap', documentId: generateId(), children: [] },
                        ]
                    },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: '3. Methodology',
                        documentId: generateId(),
                        expanded: false,
                        children: [
                            { type: 'document', id: generateId(), title: '3.1 Research Design', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: '3.2 Data Collection', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: '3.3 Analysis Methods', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: '3.4 Ethical Considerations', documentId: generateId(), children: [] },
                        ]
                    },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: '4. Results',
                        documentId: generateId(),
                        expanded: false,
                        children: [
                            { type: 'document', id: generateId(), title: '4.1 Findings', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: '4.2 Data Analysis', documentId: generateId(), children: [] },
                        ]
                    },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: '5. Discussion',
                        documentId: generateId(),
                        expanded: false,
                        children: [
                            { type: 'document', id: generateId(), title: '5.1 Interpretation', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: '5.2 Implications', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: '5.3 Limitations', documentId: generateId(), children: [] },
                        ]
                    },
                    { type: 'document', id: generateId(), title: '6. Conclusion', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'References', documentId: generateId(), children: [] },
                    {
                        type: 'folder',
                        id: generateId(),
                        name: 'Appendices',
                        documentId: generateId(),
                        expanded: false,
                        children: [
                            { type: 'document', id: generateId(), title: 'Appendix A - Raw Data', documentId: generateId(), children: [] },
                            { type: 'document', id: generateId(), title: 'Appendix B - Survey Instruments', documentId: generateId(), children: [] },
                        ]
                    },
                ]
            },
            {
                type: 'folder',
                id: generateId(),
                name: 'Literature Notes',
                documentId: generateId(),
                expanded: false,
                children: [
                    { type: 'document', id: generateId(), title: 'Source Summaries', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Quotes & Citations', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Critical Analysis', documentId: generateId(), children: [] },
                ]
            },
            {
                type: 'folder',
                id: generateId(),
                name: 'Working Files',
                documentId: generateId(),
                expanded: false,
                children: [
                    { type: 'document', id: generateId(), title: 'Outline', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Timeline', documentId: generateId(), children: [] },
                    { type: 'document', id: generateId(), title: 'Supervisor Feedback', documentId: generateId(), children: [] },
                ]
            },
            { type: 'folder', id: generateId(), name: 'Research', documentId: generateId(), children: [], expanded: false },
            { type: 'folder', id: generateId(), name: 'Trash', documentId: generateId(), children: [], expanded: false },
        ],
    },
    defaultMetadata: {
        genre: 'Academic',
    },
    tags: ['academic', 'thesis', 'paper', 'research', 'university', 'PhD', 'masters']
})
