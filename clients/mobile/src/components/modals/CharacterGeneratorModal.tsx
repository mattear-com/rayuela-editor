import { useState, useCallback, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { X, Loader2, UserPlus, RefreshCw, Sparkles, Check } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { sendChat } from '../../services/ollama'
import { useProfileStore } from '../../stores/profile'
import { useEntitiesStore, type Entity } from '../../stores/entities'

// Strip HTML tags and decode entities to get plain text from TipTap content
function stripHtml(html: string): string {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    return doc.body.textContent || ''
}

// Robust parser: tries JSON.parse first, then regex-based extraction
function parseCharactersFromResponse(response: string): GeneratedCharacter[] {
    let text = response.trim()

    // Strip markdown code blocks
    const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/)
    if (codeBlockMatch) {
        text = codeBlockMatch[1].trim()
    }

    // Extract just the array portion
    const arrayMatch = text.match(/\[\s*\{[\s\S]*\}\s*\]/)
    if (arrayMatch) {
        text = arrayMatch[0]
    }

    // Phase 1: Try strict JSON.parse with cleanup
    try {
        const cleaned = text
            .replace(/,\s*([\]\}])/g, '$1')
            .replace(/[\x00-\x1f\x7f]/g, ' ')
        const parsed = JSON.parse(cleaned)
        if (Array.isArray(parsed)) {
            return normalizeCharacters(parsed)
        }
    } catch { /* proceed to regex fallback */ }

    // Phase 2: Regex-based extraction — find each object block and extract fields
    const results: GeneratedCharacter[] = []

    // Split by object boundaries — match each {...} block
    const objectBlocks = text.match(/\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g)
    if (!objectBlocks) return results

    for (const block of objectBlocks) {
        const name = extractField(block, 'name')
        const description = extractField(block, 'description')
        if (name && description) {
            results.push({
                name,
                description,
                personality: extractField(block, 'personality') || '',
                role_in_scene: extractField(block, 'role_in_scene') || extractField(block, 'roleInScene') || extractField(block, 'role') || '',
            })
        }
        if (results.length >= 3) break
    }
    return results
}

// Extract a string field value from a JSON-like object string
function extractField(block: string, field: string): string {
    // Match "field": "value" or "field" : "value" — handle escaped and normal quotes
    const regex = new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"|"${field}"\\s*:\\s*"([^"]*)"`, 'i')
    const match = block.match(regex)
    if (match) {
        const raw = match[1] ?? match[2] ?? ''
        return raw.replace(/\\"/g, '"').replace(/\\n/g, ' ').trim()
    }
    return ''
}

// Normalize and validate parsed character objects
function normalizeCharacters(parsed: any[]): GeneratedCharacter[] {
    return parsed
        .filter((c: any) => c.name && c.description)
        .slice(0, 3)
        .map((c: any) => ({
            name: String(c.name || ''),
            description: String(c.description || ''),
            personality: String(c.personality || ''),
            role_in_scene: String(c.role_in_scene || c.roleInScene || c.role || ''),
        }))
}

interface GeneratedCharacter {
    name: string
    description: string
    personality: string
    role_in_scene: string
}

interface CharacterGeneratorModalProps {
    isOpen: boolean
    onClose: () => void
    documentContent?: string
    documentTitle?: string
    projectId: string
    existingEntities: Entity[]
}

export function CharacterGeneratorModal({
    isOpen,
    onClose,
    documentContent,
    documentTitle,
    projectId,
    existingEntities,
}: CharacterGeneratorModalProps) {
    const { t } = useTranslation()
    const { ollamaUrl, model, apiKey, aiProvider } = useProfileStore()
    const { addEntity } = useEntitiesStore()

    const [characters, setCharacters] = useState<GeneratedCharacter[]>([])
    const [isGenerating, setIsGenerating] = useState(false)
    const [userContext, setUserContext] = useState('')
    const [addedNames, setAddedNames] = useState<Set<string>>(new Set())
    const [error, setError] = useState<string | null>(null)

    // The modal stays mounted: drop results generated for another document/project
    // when it is reopened, and ignore responses from requests started before that
    const requestIdRef = useRef(0)
    const lastContextRef = useRef('')
    useEffect(() => {
        if (!isOpen) return
        const contextKey = `${projectId}::${documentTitle || ''}`
        if (lastContextRef.current && lastContextRef.current !== contextKey) {
            requestIdRef.current++
            setCharacters([])
            setAddedNames(new Set())
            setError(null)
            setIsGenerating(false)
        }
        lastContextRef.current = contextKey
    }, [isOpen, projectId, documentTitle])

    // Build the AI prompt
    const buildPrompt = useCallback(() => {
        const existingNames = existingEntities
            .filter(e => e.type === 'character')
            .map(e => e.name)
            .join(', ')

        const sceneText = documentContent
            ? stripHtml(documentContent).substring(0, 4000)
            : ''

        let prompt = `You are a creative writing assistant. Analyze the following scene and generate exactly 3 NEW characters that would add depth, conflict, or richness to the narrative.

IMPORTANT RULES:
- Respond ONLY with a valid JSON array, no other text
- Each character must be unique and different from existing characters
- Names should fit the cultural/temporal setting of the story
- Descriptions should be vivid and specific (2-3 sentences)
- Personality should highlight key traits (1-2 sentences)
- Role in scene should explain how they enrich the narrative (1-2 sentences)`

        if (existingNames) {
            prompt += `\n\nEXISTING CHARACTERS (do NOT repeat these): ${existingNames}`
        }

        if (documentTitle) {
            prompt += `\n\nDOCUMENT TITLE: "${documentTitle}"`
        }

        if (sceneText) {
            prompt += `\n\nSCENE TEXT:\n---\n${sceneText}\n---`
        }

        if (userContext.trim()) {
            prompt += `\n\nADDITIONAL INSTRUCTIONS FROM THE WRITER: ${userContext.trim()}`
        }

        prompt += `\n\nRespond with a JSON array of exactly 3 objects with these fields:
[
  {
    "name": "Full character name",
    "description": "Physical and contextual description",
    "personality": "Key personality traits",
    "role_in_scene": "How they enrich the narrative"
  }
]`

        return prompt
    }, [documentContent, documentTitle, existingEntities, userContext])

    // Generate characters
    const handleGenerate = useCallback(async () => {
        const requestId = ++requestIdRef.current
        setIsGenerating(true)
        setError(null)
        setCharacters([])

        try {
            const sysPrompt = 'You are a creative writing assistant.'

            const config = {
                baseUrl: ollamaUrl,
                model,
                systemPrompt: sysPrompt,
                apiKey: aiProvider === 'cloud' ? apiKey : undefined,
            }

            const prompt = buildPrompt()
            const response = await sendChat(
                [{ role: 'user', content: prompt }],
                config
            )

            // Robust parsing: try JSON.parse first, regex fallback second
            const characters = parseCharactersFromResponse(response)
            if (requestId !== requestIdRef.current) return
            if (characters.length > 0) {
                setCharacters(characters)
            } else {
                throw new Error('Could not parse AI response')
            }
        } catch (err: any) {
            if (requestId !== requestIdRef.current) return
            setError(err.message || 'Failed to generate characters')
        } finally {
            if (requestId === requestIdRef.current) setIsGenerating(false)
        }
    }, [buildPrompt, ollamaUrl, model, apiKey, aiProvider])

    // Add character to entities
    const handleAddToEntities = useCallback((char: GeneratedCharacter) => {
        try {
            addEntity({
                name: char.name,
                type: 'character',
                description: char.description,
                notes: `🎭 ${t('characterGenerator.personality', 'Personality')}: ${char.personality}\n\n📖 ${t('characterGenerator.roleInScene', 'Role in scene')}: ${char.role_in_scene}`,
                projectId,
                tags: ['ai-generated'],
            })
            setAddedNames(prev => new Set([...prev, char.name]))
        } catch {
            // ignore unexpected errors
        }
    }, [addEntity, projectId, t])

    if (!isOpen) return null

    return createPortal(
        <div className="modal-overlay-mobile" onClick={onClose} style={{ zIndex: 10000 }}>
            <div
                className="modal-mobile"
                onClick={e => e.stopPropagation()}
                style={{
                    maxWidth: 520,
                    width: '95%',
                    maxHeight: '90vh',
                    display: 'flex',
                    flexDirection: 'column',
                }}
            >
                {/* Header */}
                <div className="modal-header-mobile" style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '16px 20px',
                    borderBottom: '1px solid var(--color-border)',
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <div style={{
                            width: 36,
                            height: 36,
                            borderRadius: '50%',
                            background: 'linear-gradient(135deg, #8b5cf6, #6366f1)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: '#fff',
                            fontSize: '1rem',
                        }}>
                            <Sparkles size={18} />
                        </div>
                        <div>
                            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: 'var(--color-text)' }}>
                                {t('characterGenerator.title', 'Generar Personajes con IA')}
                            </h3>
                            <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                                {documentTitle
                                    ? t('characterGenerator.subtitleWithDoc', 'Basado en "{{doc}}"', { doc: documentTitle })
                                    : t('characterGenerator.subtitle', 'Genera personajes para tu escena')}
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            color: 'var(--color-text-muted)',
                            padding: 4,
                        }}
                    >
                        <X size={20} />
                    </button>
                </div>

                {/* Body - scrollable */}
                <div style={{
                    flex: 1,
                    overflowY: 'auto',
                    padding: '16px 20px',
                }}>
                    {/* User context input */}
                    <div style={{ marginBottom: 16 }}>
                        <label style={{
                            display: 'block',
                            fontSize: '0.8rem',
                            fontWeight: 500,
                            color: 'var(--color-text-muted)',
                            marginBottom: 6,
                        }}>
                            {t('characterGenerator.contextLabel', 'Instrucciones adicionales (opcional)')}
                        </label>
                        <div style={{ display: 'flex', gap: 8 }}>
                            <input
                                type="text"
                                value={userContext}
                                onChange={e => setUserContext(e.target.value)}
                                placeholder={t('characterGenerator.inputPlaceholder', 'Ej: necesito un antagonista misterioso...')}
                                onKeyDown={e => {
                                    if (e.key === 'Enter' && !isGenerating) handleGenerate()
                                }}
                                style={{
                                    flex: 1,
                                    padding: '10px 12px',
                                    borderRadius: 8,
                                    border: '1px solid var(--color-border)',
                                    background: 'var(--color-bg-secondary)',
                                    color: 'var(--color-text)',
                                    fontSize: '0.85rem',
                                    outline: 'none',
                                }}
                            />
                            <button
                                onClick={handleGenerate}
                                disabled={isGenerating}
                                style={{
                                    padding: '10px 16px',
                                    borderRadius: 8,
                                    border: 'none',
                                    background: isGenerating
                                        ? 'var(--color-bg-tertiary)'
                                        : 'linear-gradient(135deg, #8b5cf6, #6366f1)',
                                    color: '#fff',
                                    cursor: isGenerating ? 'not-allowed' : 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 6,
                                    fontSize: '0.85rem',
                                    fontWeight: 600,
                                    whiteSpace: 'nowrap',
                                    transition: 'all 0.2s ease',
                                }}
                            >
                                {isGenerating ? (
                                    <><Loader2 size={16} className="spin" /> {t('characterGenerator.generating', 'Generando...')}</>
                                ) : characters.length > 0 ? (
                                    <><RefreshCw size={16} /> {t('characterGenerator.regenerate', 'Regenerar')}</>
                                ) : (
                                    <><Sparkles size={16} /> {t('characterGenerator.generate', 'Generar')}</>
                                )}
                            </button>
                        </div>
                    </div>

                    {/* Error */}
                    {error && (
                        <div style={{
                            padding: '10px 14px',
                            borderRadius: 8,
                            background: 'rgba(239, 68, 68, 0.1)',
                            border: '1px solid rgba(239, 68, 68, 0.2)',
                            color: '#ef4444',
                            fontSize: '0.82rem',
                            marginBottom: 16,
                        }}>
                            ❌ {error}
                        </div>
                    )}

                    {/* Loading state */}
                    {isGenerating && characters.length === 0 && (
                        <div style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: 12,
                            padding: '40px 20px',
                            color: 'var(--color-text-muted)',
                        }}>
                            <div style={{
                                width: 56,
                                height: 56,
                                borderRadius: '50%',
                                background: 'linear-gradient(135deg, rgba(139, 92, 246, 0.15), rgba(99, 102, 241, 0.15))',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}>
                                <Loader2 size={28} className="spin" style={{ color: '#8b5cf6' }} />
                            </div>
                            <div style={{ fontSize: '0.9rem', fontWeight: 500 }}>
                                {t('characterGenerator.generating', 'Generando...')}
                            </div>
                            <div style={{ fontSize: '0.78rem', textAlign: 'center', maxWidth: 280 }}>
                                {t('characterGenerator.generatingHint', 'Analizando tu escena y creando personajes que aporten valor narrativo...')}
                            </div>
                        </div>
                    )}

                    {/* Empty state */}
                    {!isGenerating && characters.length === 0 && !error && (
                        <div style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: 12,
                            padding: '40px 20px',
                            color: 'var(--color-text-muted)',
                        }}>
                            <div style={{ fontSize: '2.5rem' }}>👤✨</div>
                            <div style={{ fontSize: '0.88rem', fontWeight: 500, color: 'var(--color-text)' }}>
                                {t('characterGenerator.emptyTitle', 'Genera personajes para tu escena')}
                            </div>
                            <div style={{ fontSize: '0.78rem', textAlign: 'center', maxWidth: 300, lineHeight: 1.5 }}>
                                {t('characterGenerator.emptyHint', 'La IA analizará tu texto actual y sugerirá 3 personajes que aporten profundidad, conflicto o riqueza a tu narrativa.')}
                            </div>
                        </div>
                    )}

                    {/* Character cards */}
                    {characters.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                            {characters.map((char, idx) => {
                                const isAdded = addedNames.has(char.name)
                                return (
                                    <div
                                        key={idx}
                                        style={{
                                            borderRadius: 12,
                                            border: '1px solid var(--color-border)',
                                            background: 'var(--color-bg-secondary)',
                                            overflow: 'hidden',
                                            transition: 'all 0.2s ease',
                                        }}
                                    >
                                        {/* Card header with gradient */}
                                        <div style={{
                                            padding: '12px 16px',
                                            background: idx === 0
                                                ? 'linear-gradient(135deg, rgba(139, 92, 246, 0.12), rgba(99, 102, 241, 0.08))'
                                                : idx === 1
                                                    ? 'linear-gradient(135deg, rgba(236, 72, 153, 0.12), rgba(244, 114, 182, 0.08))'
                                                    : 'linear-gradient(135deg, rgba(16, 185, 129, 0.12), rgba(52, 211, 153, 0.08))',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                        }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                                <div style={{
                                                    width: 32,
                                                    height: 32,
                                                    borderRadius: '50%',
                                                    background: idx === 0 ? '#8b5cf6' : idx === 1 ? '#ec4899' : '#10b981',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    color: '#fff',
                                                    fontSize: '0.85rem',
                                                    fontWeight: 700,
                                                }}>
                                                    {char.name.charAt(0).toUpperCase()}
                                                </div>
                                                <div>
                                                    <div style={{ fontWeight: 600, fontSize: '0.9rem', color: 'var(--color-text)' }}>
                                                        {char.name}
                                                    </div>
                                                </div>
                                            </div>
                                            <button
                                                onClick={() => handleAddToEntities(char)}
                                                disabled={isAdded}
                                                style={{
                                                    padding: '6px 12px',
                                                    borderRadius: 6,
                                                    border: 'none',
                                                    background: isAdded
                                                        ? 'rgba(16, 185, 129, 0.15)'
                                                        : 'var(--color-bg-tertiary)',
                                                    color: isAdded
                                                        ? '#10b981'
                                                        : 'var(--color-text)',
                                                    cursor: isAdded ? 'default' : 'pointer',
                                                    fontSize: '0.75rem',
                                                    fontWeight: 600,
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: 4,
                                                    transition: 'all 0.2s ease',
                                                }}
                                            >
                                                {isAdded ? (
                                                    <><Check size={14} /> {t('characterGenerator.added', 'Agregado')}</>
                                                ) : (
                                                    <><UserPlus size={14} /> {t('characterGenerator.addToEntities', 'Agregar')}</>
                                                )}
                                            </button>
                                        </div>
                                        {/* Card body */}
                                        <div style={{ padding: '12px 16px' }}>
                                            <p style={{
                                                margin: '0 0 10px',
                                                fontSize: '0.82rem',
                                                lineHeight: 1.55,
                                                color: 'var(--color-text)',
                                            }}>
                                                {char.description}
                                            </p>
                                            <div style={{
                                                display: 'flex',
                                                flexDirection: 'column',
                                                gap: 6,
                                            }}>
                                                <div style={{
                                                    fontSize: '0.78rem',
                                                    color: 'var(--color-text-muted)',
                                                    display: 'flex',
                                                    gap: 6,
                                                }}>
                                                    <span style={{ fontWeight: 600, flexShrink: 0 }}>
                                                        🎭 {t('characterGenerator.personality', 'Personalidad')}:
                                                    </span>
                                                    <span>{char.personality}</span>
                                                </div>
                                                <div style={{
                                                    fontSize: '0.78rem',
                                                    color: 'var(--color-text-muted)',
                                                    display: 'flex',
                                                    gap: 6,
                                                }}>
                                                    <span style={{ fontWeight: 600, flexShrink: 0 }}>
                                                        📖 {t('characterGenerator.roleInScene', 'Rol en la escena')}:
                                                    </span>
                                                    <span>{char.role_in_scene}</span>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>,
        document.body
    )
}
