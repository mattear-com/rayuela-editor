/**
 * Comments Store
 * 
 * Manages document comments with:
 * - Text selection highlighting
 * - Comment threads with replies
 * - Resolved/unresolved status
 */

import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { indexedDBStorage, migrateFromLocalStorage } from './indexeddb-storage'
import { trackComment } from '../services/telemetry'


// Migrate from localStorage to IndexedDB on load
migrateFromLocalStorage('rayuela-comments-storage')

export interface CommentReply {
    id: string
    content: string
    author: string
    createdAt: string
}

export interface Comment {
    id: string
    documentId: string
    // Selection info
    selectedText: string
    highlightId: string // Used to link to TipTap mark
    // Comment content
    content: string
    author: string
    createdAt: string
    updatedAt: string
    // Status
    resolved: boolean
    resolvedAt?: string
    resolvedBy?: string
    // Replies
    replies: CommentReply[]
}

interface CommentsState {
    comments: Map<string, Comment[]> // documentId -> comments[]
    activeCommentId: string | null

    // Actions
    addComment: (documentId: string, selectedText: string, content: string, author?: string) => string
    updateComment: (documentId: string, commentId: string, content: string) => void
    deleteComment: (documentId: string, commentId: string) => void
    resolveComment: (documentId: string, commentId: string, author?: string) => void
    reopenComment: (documentId: string, commentId: string) => void

    // Bulk operations
    setDocumentComments: (documentId: string, comments: Comment[]) => void
    cleanupDuplicates: () => number

    // Replies
    addReply: (documentId: string, commentId: string, content: string, author?: string) => void
    deleteReply: (documentId: string, commentId: string, replyId: string) => void

    // Navigation
    setActiveComment: (commentId: string | null) => void
    getComments: (documentId: string) => Comment[]
    getUnresolvedCount: (documentId: string) => number
}

const generateId = () => crypto.randomUUID()

export const useCommentsStore = create<CommentsState>()(
    persist(
        (set, get) => ({
            comments: new Map(),
            activeCommentId: null,

            addComment: (documentId, selectedText, content, author = 'Author') => {
                const id = generateId()
                const highlightId = `comment-${id}`
                const now = new Date().toISOString()

                const comment: Comment = {
                    id,
                    documentId,
                    selectedText,
                    highlightId,
                    content,
                    author,
                    createdAt: now,
                    updatedAt: now,
                    resolved: false,
                    replies: [],
                }

                set((state) => {
                    const newComments = new Map(state.comments)
                    const docComments = [...(newComments.get(documentId) || []), comment]
                    newComments.set(documentId, docComments)
                    return { comments: newComments, activeCommentId: id }
                })

                trackComment()

                return highlightId
            },

            setDocumentComments: (documentId, comments) => {
                set((state) => {
                    const newComments = new Map(state.comments)
                    newComments.set(documentId, comments)
                    return { comments: newComments }
                })
            },

            cleanupDuplicates: () => {
                const state = get()
                const newComments = new Map<string, Comment[]>()
                let totalRemoved = 0

                for (const [docId, comments] of state.comments.entries()) {
                    const seen = new Set<string>()
                    const unique: Comment[] = []
                    for (const c of comments) {
                        const key = `${c.selectedText || ''}|||${c.content || ''}`
                        if (seen.has(key)) {
                            totalRemoved++
                            continue
                        }
                        seen.add(key)
                        unique.push(c)
                    }
                    newComments.set(docId, unique)
                }

                if (totalRemoved > 0) {
                    set({ comments: newComments })
                    console.warn(`[CommentsStore] Cleaned up ${totalRemoved} duplicate comments`)
                }
                return totalRemoved
            },

            updateComment: (documentId, commentId, content) => {
                set((state) => {
                    const newComments = new Map(state.comments)
                    const docComments = newComments.get(documentId) || []
                    const updated = docComments.map(c =>
                        c.id === commentId
                            ? { ...c, content, updatedAt: new Date().toISOString() }
                            : c
                    )
                    newComments.set(documentId, updated)
                    return { comments: newComments }
                })


            },

            deleteComment: (documentId, commentId) => {
                set((state) => {
                    const newComments = new Map(state.comments)
                    const docComments = newComments.get(documentId) || []
                    newComments.set(documentId, docComments.filter(c => c.id !== commentId))
                    return {
                        comments: newComments,
                        activeCommentId: state.activeCommentId === commentId ? null : state.activeCommentId
                    }
                })


            },

            resolveComment: (documentId, commentId, author = 'Author') => {
                set((state) => {
                    const newComments = new Map(state.comments)
                    const docComments = newComments.get(documentId) || []
                    const updated = docComments.map(c =>
                        c.id === commentId
                            ? { ...c, resolved: true, resolvedAt: new Date().toISOString(), resolvedBy: author }
                            : c
                    )
                    newComments.set(documentId, updated)
                    return { comments: newComments }
                })


            },

            reopenComment: (documentId, commentId) => {
                set((state) => {
                    const newComments = new Map(state.comments)
                    const docComments = newComments.get(documentId) || []
                    const updated = docComments.map(c =>
                        c.id === commentId
                            ? { ...c, resolved: false, resolvedAt: undefined, resolvedBy: undefined }
                            : c
                    )
                    newComments.set(documentId, updated)
                    return { comments: newComments }
                })


            },

            addReply: (documentId, commentId, content, author = 'Author') => {
                const reply: CommentReply = {
                    id: generateId(),
                    content,
                    author,
                    createdAt: new Date().toISOString(),
                }

                set((state) => {
                    const newComments = new Map(state.comments)
                    const docComments = newComments.get(documentId) || []
                    const updated = docComments.map(c =>
                        c.id === commentId
                            ? { ...c, replies: [...c.replies, reply], updatedAt: new Date().toISOString() }
                            : c
                    )
                    newComments.set(documentId, updated)
                    return { comments: newComments }
                })


            },

            deleteReply: (documentId, commentId, replyId) => {
                set((state) => {
                    const newComments = new Map(state.comments)
                    const docComments = newComments.get(documentId) || []
                    const updated = docComments.map(c =>
                        c.id === commentId
                            ? { ...c, replies: c.replies.filter(r => r.id !== replyId) }
                            : c
                    )
                    newComments.set(documentId, updated)
                    return { comments: newComments }
                })


            },

            setActiveComment: (commentId) => {
                set({ activeCommentId: commentId })
            },

            getComments: (documentId) => {
                return get().comments.get(documentId) || []
            },

            getUnresolvedCount: (documentId) => {
                const comments = get().comments.get(documentId) || []
                return comments.filter(c => !c.resolved).length
            },
        }),
        {
            name: 'rayuela-comments-storage',
            storage: createJSONStorage(() => indexedDBStorage),
            partialize: (state) => ({
                comments: Array.from(state.comments.entries()),
            }),
            merge: (persistedState: unknown, currentState) => {
                const persisted = persistedState as {
                    comments?: [string, Comment[]][]
                }

                return {
                    ...currentState,
                    comments: new Map(persisted?.comments || []),
                }
            },
        }
    )
)
