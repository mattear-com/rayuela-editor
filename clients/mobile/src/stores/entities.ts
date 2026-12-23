// Entities store - manages story entities (characters, places, memories, things)
import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { indexedDBStorage } from './indexeddb-storage'

export type EntityType = 'character' | 'place' | 'memory' | 'thing'

export interface Entity {
    id: string
    name: string
    type: EntityType
    description: string
    notes: string
    image?: string // Base64 encoded image
    tags?: string[]
    urls?: string[]
    projectId: string
    createdAt: string
    updatedAt: string
}

interface EntitiesState {
    entities: Entity[]

    // Actions
    addEntity: (entity: Omit<Entity, 'id' | 'createdAt' | 'updatedAt'>) => Entity
    updateEntity: (id: string, updates: Partial<Entity>) => void
    deleteEntity: (id: string) => void
    setEntities: (entities: Entity[]) => void // For sync
    getEntityByName: (name: string, projectId: string) => Entity | undefined
    getEntitiesByProject: (projectId: string) => Entity[]
    getEntitiesByType: (projectId: string, type: EntityType) => Entity[]
}

export const useEntitiesStore = create<EntitiesState>()(
    persist(
        (set, get) => ({
            entities: [],

            addEntity: (entityData) => {
                const now = new Date().toISOString()
                const entity: Entity = {
                    ...entityData,
                    id: crypto.randomUUID(),
                    createdAt: now,
                    updatedAt: now,
                }

                set(state => ({
                    entities: [...state.entities, entity]
                }))

                // Note: Sync is triggered from EntityModal component to avoid circular deps

                return entity
            },

            updateEntity: (id, updates) => {
                set(state => ({
                    entities: state.entities.map(e =>
                        e.id === id
                            ? { ...e, ...updates, updatedAt: new Date().toISOString() }
                            : e
                    )
                }))

                // Note: Sync is triggered from EntityModal component to avoid circular deps
            },

            deleteEntity: (id) => {
                set(state => ({
                    entities: state.entities.filter(e => e.id !== id)
                }))

                // Note: Sync is triggered from component to avoid circular deps
            },

            setEntities: (entities) => {
                set({ entities })
            },

            getEntityByName: (name, projectId) => {
                const normalizedName = name.toLowerCase().trim()
                return get().entities.find(
                    e => e.name.toLowerCase().trim() === normalizedName && e.projectId === projectId
                )
            },

            getEntitiesByProject: (projectId) => {
                return get().entities.filter(e => e.projectId === projectId)
            },

            getEntitiesByType: (projectId, type) => {
                return get().entities.filter(e => e.projectId === projectId && e.type === type)
            },
        }),
        {
            name: 'rayuela-entities-storage',
            storage: createJSONStorage(() => indexedDBStorage), // Use IndexedDB for robustness
        }
    )
)

// Entity type labels for UI
export const entityTypeLabels: Record<EntityType, { emoji: string; label: string; labelEs: string }> = {
    character: { emoji: '👤', label: 'Character', labelEs: 'Personaje' },
    place: { emoji: '📍', label: 'Place', labelEs: 'Lugar' },
    memory: { emoji: '💭', label: 'Memory', labelEs: 'Recuerdo' },
    thing: { emoji: '📦', label: 'Thing', labelEs: 'Cosa' },
}
