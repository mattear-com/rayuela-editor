import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { Send, Loader2, Trash2, Bot, User, AlertCircle, FileText } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useProfileStore } from '../stores/profile'
import { useEditorStore } from '../stores/editor'
import { streamChat, shouldBlockConnection } from '../services/ollama'
import { trackAIChat } from '../services/telemetry'
import { MarkdownMessage } from './MarkdownMessage'

interface Message {
    id: string
    role: 'user' | 'assistant'
    content: string
    timestamp: Date
}

interface AIChatPanelProps {
    documentTitle?: string
    documentContent?: string
}

export function AIChatPanel({ documentTitle, documentContent }: AIChatPanelProps = {}) {
    const { t } = useTranslation()
    const { ollamaUrl, model, systemPrompt, aiProvider, apiKey } = useProfileStore()
    const aiReady = useProfileStore(s => s.aiEnabled)
    const { documents } = useEditorStore()
    const [messages, setMessages] = useState<Message[]>([])
    const [input, setInput] = useState('')
    const [isLoading, setIsLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [referencedDocs, setReferencedDocs] = useState<string[]>([])
    // Built-in persona (local app: no server persona list)
    const [personaName] = useState('Cortázar')
    const [personaIcon] = useState('✍️')
    // Always read the live prompt (a useState copy went stale after editing it in Settings)
    const personaSystemPrompt = systemPrompt
    // Stop consuming the stream when the panel unmounts (tab switch) mid-request
    const isMountedRef = useRef(true)
    useEffect(() => {
        isMountedRef.current = true
        return () => { isMountedRef.current = false }
    }, [])
    const messagesEndRef = useRef<HTMLDivElement>(null)
    const inputRef = useRef<HTMLTextAreaElement>(null)

    // Get documents as array for searching
    const documentsArray = useMemo(() => Array.from(documents.values()), [documents])

    // Parse %(docname) references from text and find matching documents
    const parseDocumentReferences = useCallback((text: string) => {
        const pattern = /%\(([^)]+)\)/g
        const matches: Array<{ match: string; docName: string }> = []
        let match
        while ((match = pattern.exec(text)) !== null) {
            matches.push({ match: match[0], docName: match[1] })
        }
        return matches
    }, [])

    // Find document by name (case-insensitive partial match)
    const findDocumentByName = useCallback((name: string) => {
        const searchTerm = name.toLowerCase().trim()
        return documentsArray.find(doc =>
            doc.title.toLowerCase().includes(searchTerm) ||
            doc.title.toLowerCase() === searchTerm
        )
    }, [documentsArray])

    // Auto-scroll to bottom
    const scrollToBottom = useCallback(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }, [])

    useEffect(() => {
        scrollToBottom()
    }, [messages, scrollToBottom])

    // Send message
    const handleSend = async () => {
        if (!input.trim() || isLoading) return

        // Check if we should block the connection (mobile + localhost)
        const blockReason = shouldBlockConnection(ollamaUrl)
        if (blockReason === 'MOBILE_LOCALHOST') {
            setError('📱 You\'re on mobile with "localhost" configured. Go to Settings and enter your PC\'s local IP (e.g., 192.168.1.X:11434)')
            return
        }

        const userMessage: Message = {
            id: crypto.randomUUID(),
            role: 'user',
            content: input.trim(),
            timestamp: new Date()
        }

        setMessages(prev => [...prev, userMessage])
        setInput('')
        setIsLoading(true)
        setError(null)
        trackAIChat(model || 'unknown')

        // Create assistant message placeholder
        const assistantId = crypto.randomUUID()
        setMessages(prev => [...prev, {
            id: assistantId,
            role: 'assistant',
            content: '',
            timestamp: new Date()
        }])

        try {
            const chatMessages = messages.map(m => ({
                role: m.role,
                content: m.content
            }))

            // Parse document references in user message
            const docRefs = parseDocumentReferences(userMessage.content)
            let enhancedUserContent = userMessage.content
            const foundDocs: string[] = []

            // Find and inject referenced documents
            for (const ref of docRefs) {
                const doc = findDocumentByName(ref.docName)
                if (doc) {
                    foundDocs.push(doc.title)
                    const docContent = doc.content?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || ''
                    const truncatedContent = docContent.substring(0, 2000) + (docContent.length > 2000 ? '...' : '')
                    enhancedUserContent = enhancedUserContent.replace(
                        ref.match,
                        `[Document: "${doc.title}"]\n---\n${truncatedContent}\n---`
                    )
                } else {
                    enhancedUserContent = enhancedUserContent.replace(
                        ref.match,
                        `[Document "${ref.docName}" not found]`
                    )
                }
            }

            setReferencedDocs(foundDocs)
            chatMessages.push({ role: 'user', content: enhancedUserContent })

            // Build enhanced system prompt with document context
            let enhancedSystemPrompt = personaSystemPrompt
            if (documentContent) {
                const wordCount = documentContent.split(/\s+/).filter(w => w.length > 0).length
                enhancedSystemPrompt += `\n\nYou are currently helping the writer with their document${documentTitle ? ` titled "${documentTitle}"` : ''}. ` +
                    `The document contains approximately ${wordCount} words. Here is the current content for context:\n\n---\n${documentContent.substring(0, 3000)}${documentContent.length > 3000 ? '\n... [truncated]' : ''}\n---`
            }

            const config = {
                baseUrl: ollamaUrl,
                model,
                systemPrompt: enhancedSystemPrompt,
                apiKey: aiProvider === 'cloud' ? apiKey : undefined
            }

            for await (const chunk of streamChat(chatMessages, config)) {
                if (!isMountedRef.current) break
                setMessages(prev => prev.map(m =>
                    m.id === assistantId
                        ? { ...m, content: m.content + chunk }
                        : m
                ))
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : t('ai.error'))
            // Remove empty assistant message on error
            setMessages(prev => prev.filter(m => m.id !== assistantId || m.content))
        } finally {
            setIsLoading(false)
        }
    }

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            handleSend()
        }
    }

    const clearChat = () => {
        setMessages([])
        setError(null)
        setReferencedDocs([])
    }

    // AI toggle off
    if (!aiReady) {
        return (
            <div className="ai-chat-panel">
                <div className="ai-chat-disabled">
                    <Bot size={48} />
                    <h3>{t('ai.assistantDisabled')}</h3>
                    <p>{t('ai.enableHint')}</p>
                </div>
            </div>
        )
    }

    return (
        <div className="ai-chat-panel">
            <div className="ai-chat-header">
                <div className="ai-chat-title">
                    <Bot size={18} />
                    <span>{personaIcon} {personaName}</span>
                    <span className="ai-chat-model">{model}</span>
                    {documentTitle && (
                        <span className="ai-chat-context" title={`${t('ai.docReference', { doc: documentTitle })}`}>📄</span>
                    )}
                </div>
                <button
                    className="ai-chat-clear"
                    onClick={clearChat}
                    title={t('ai.clear')}
                    disabled={messages.length === 0}
                >
                    <Trash2 size={16} />
                </button>
            </div>

            <div className="ai-chat-messages">
                {messages.length === 0 && (
                    <div className="ai-chat-empty">
                        <Bot size={32} />
                        <p>{t('ai.greeting', { persona: personaName })}</p>
                        <p className="ai-chat-hint">{t('ai.greetingHint')}</p>
                        <p className="ai-chat-hint">{t('ai.dragHint')}</p>
                    </div>
                )}

                {messages.map(message => (
                    <div
                        key={message.id}
                        className={`ai-chat-message ${message.role}`}
                    >
                        <div className="ai-chat-message-icon">
                            {message.role === 'user' ? <User size={16} /> : <Bot size={16} />}
                        </div>
                        <div className="ai-chat-message-content">
                            {message.content ? (
                                message.role === 'assistant' ? (
                                    <MarkdownMessage content={message.content} />
                                ) : (
                                    message.content
                                )
                            ) : (
                                <span className="ai-chat-thinking">
                                    <Loader2 size={14} className="spin" />
                                    {t('ai.thinking')}
                                </span>
                            )}
                        </div>
                    </div>
                ))}

                {error && (
                    <div className="ai-chat-error">
                        <AlertCircle size={16} />
                        <span>{error}</span>
                    </div>
                )}

                <div ref={messagesEndRef} />
            </div>

            <div className="ai-chat-input-area">
                {referencedDocs.length > 0 && (
                    <div className="ai-chat-refs">
                        <FileText size={12} />
                        <span>{t('ai.docReference', { doc: referencedDocs.join(', ') })}</span>
                    </div>
                )}
                <textarea
                    ref={inputRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    placeholder={t('ai.placeholder', { persona: personaName })}
                    rows={2}
                    disabled={isLoading}
                />
                <button
                    onClick={handleSend}
                    disabled={!input.trim() || isLoading}
                    className="ai-chat-send"
                >
                    {isLoading ? <Loader2 size={18} className="spin" /> : <Send size={18} />}
                </button>
            </div>

            <div className="ai-chat-footer">
                <span>{aiProvider === 'local' ? `🔒 ${t('ai.localMode')}` : `☁️ ${t('ai.cloudMode')}`}</span>
                <span>•</span>
                <span>{ollamaUrl}</span>
            </div>
        </div>
    )
}
