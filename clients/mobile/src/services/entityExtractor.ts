/**
 * AI Entity Extractor & Relationship Detector
 * 
 * Reads all project documents and uses AI to identify
 * characters, places, memories, and things mentioned in the text
 * that are NOT yet tracked as entities.
 * 
 * After extracting entities, detects relationships between:
 * - Entity ↔ Entity (e.g. "Ana is Carlos's mother")
 * - Document ↔ Entity (e.g. "Chapter 3 mentions Ana")
 * - Document ↔ Document (e.g. "Chapter 5 continues Chapter 3's plot")
 * 
 * Processes documents in batches to handle large novels (50-100+ chapters).
 * Uses streaming for real-time progress feedback.
 */

import { useEditorStore, type BinderNode } from '../stores/editor'
import { useEntitiesStore, type EntityType } from '../stores/entities'
import { streamChat } from '../services/ollama'

interface ExtractedEntity {
    name: string
    type: EntityType
    description: string
}

export interface ExtractionProgress {
    phase: 'collecting' | 'analyzing' | 'creating' | 'relationships' | 'done' | 'error'
    message: string
    percent: number
    aiResponseSoFar?: string
    batchInfo?: string       // e.g. "Lote 3/12"
    currentBatch?: number
    totalBatches?: number
    entitiesFound?: number   // running total of entities found so far
    etaSeconds?: number      // estimated seconds remaining
    totalWords?: number      // total words in project
}

export interface ExtractionResult {
    entities: ExtractedEntity[]
    skippedDuplicates: number
    connectionsCreated: number
}

function getPlainText(html: string): string {
    const div = document.createElement('div')
    // Keep block boundaries as line breaks: bare textContent glues "…dijo.</p><p>Ana…"
    // into "dijo.Ana", which hides names from the model
    div.innerHTML = html.replace(/<\/(?:p|div|h[1-6]|li|blockquote|tr)>|<br\s*\/?>/gi, '$&\n')
    return div.textContent || div.innerText || ''
}

function collectDocumentIds(node: BinderNode): string[] {
    const ids: string[] = []
    // Image nodes hold no text
    if (node.type === 'image') return ids
    // FileGroup-unified: check documentId first, fallback to node.id for leaf nodes
    if (node.documentId) {
        ids.push(node.documentId)
    } else if (!node.children || node.children.length === 0) {
        ids.push(node.id)
    }
    if (node.children) {
        for (const child of node.children) {
            // Deleted documents (Trash folder) must not produce entities or connections
            if (child.type === 'folder' && (child.name === 'Trash' || child.title === 'Trash')) continue
            ids.push(...collectDocumentIds(child))
        }
    }
    return ids
}

/** Simple text language detection — returns 'es' or 'en' based on common word frequency */
function detectTextLanguage(text: string): 'es' | 'en' {
    const sample = text.substring(0, 5000).toLowerCase()
    // Common Spanish words that rarely appear in English text
    const esWords = ['el', 'la', 'los', 'las', 'un', 'una', 'del', 'que', 'en', 'es', 'por', 'con', 'para', 'como', 'pero', 'más', 'este', 'esta', 'ese', 'esa', 'fue', 'ser', 'había', 'tiene', 'también', 'sobre', 'cuando', 'donde', 'entre', 'puede', 'todos', 'después', 'otro', 'otra', 'tiempo', 'muy', 'ahora', 'cada', 'hacer', 'desde', 'porque', 'dijo', 'estaba', 'entonces']
    // Common English words that rarely appear in Spanish text
    const enWords = ['the', 'and', 'was', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'his', 'one', 'our', 'out', 'has', 'have', 'been', 'said', 'each', 'she', 'which', 'their', 'will', 'from', 'this', 'that', 'with', 'they', 'would', 'there', 'what', 'about', 'could', 'other', 'into', 'than', 'them', 'these', 'some', 'when', 'just', 'know']

    const words = sample.split(/\s+/)
    let esScore = 0
    let enScore = 0
    for (const w of words) {
        if (esWords.includes(w)) esScore++
        if (enWords.includes(w)) enScore++
    }
    return esScore > enScore * 1.5 ? 'es' : 'en'
}

/** Build a prompt for one batch of documents */
function buildBatchPrompt(batchText: string, alreadyFoundNames: string[]): string {
    const alreadyList = alreadyFoundNames.length > 0
        ? `\n\nENTITIES ALREADY FOUND (do NOT repeat these):\n${alreadyFoundNames.map(n => `- ${n}`).join('\n')}`
        : ''

    return `You are an entity extractor for a writing project. Analyze the following manuscript text and identify ALL named entities.

TYPES:
- "character": Named people or beings
- "place": Named locations
- "memory": Named events or historical moments
- "thing": Named important objects or artifacts

RULES:
1. ONLY extract entities EXPLICITLY mentioned. Do NOT invent.
2. Description: 1-2 sentences paraphrasing what the text says.
3. CRITICAL: ALL descriptions MUST be written in the SAME LANGUAGE as the manuscript text below. If the text is in English, write descriptions in English. If in Spanish, write in Spanish. Do NOT mix languages.
4. Only proper names or distinctive named items, no generic terms.
${alreadyList}

TEXT:
${batchText}

Respond ONLY with a JSON array, no markdown, no explanation:
[{"name":"...","type":"character|place|memory|thing","description":"..."}]
Empty if none: []`
}

function parseAIResponse(response: string): ExtractedEntity[] {
    const jsonMatch = response.match(/\[[\s\S]*\]/)
    if (!jsonMatch) {
        console.log('[EntityExtractor] No JSON array in response:', response.substring(0, 200))
        return []
    }
    try {
        const parsed = JSON.parse(jsonMatch[0])
        if (!Array.isArray(parsed)) return []
        return parsed
            .filter((e: any) =>
                e.name && typeof e.name === 'string' &&
                e.type && ['character', 'place', 'memory', 'thing'].includes(e.type) &&
                e.description && typeof e.description === 'string'
            )
            .map((e: any) => ({
                name: e.name.trim(),
                type: e.type as EntityType,
                description: e.description.trim(),
            }))
    } catch (err) {
        console.log('[EntityExtractor] JSON parse error:', err, '\nRaw:', response.substring(0, 500))
        return []
    }
}

// === Relationship detection ===

interface ExtractedRelationship {
    from: string  // entity name or document title
    to: string    // entity name or document title
    label: string // e.g. "mother of", "appears in", "continues"
}

function buildRelationshipPrompt(
    batchText: string,
    entityNames: string[],
    docTitles: string[]
): string {
    return `You are a relationship detector for a writing project. Analyze the following manuscript text and identify relationships.

KNOWN ENTITIES:
${entityNames.map(n => `- ${n}`).join('\n')}

DOCUMENT TITLES:
${docTitles.map(t => `- ${t}`).join('\n')}

DETECT these relationship types:
1. Entity ↔ Entity: characters who interact, places connected to characters, etc.
2. Document ↔ Entity: which entities appear/are mentioned in which documents.
3. Document ↔ Document: documents that share plot threads, continue each other, etc.

RULES:
1. ONLY use names from the KNOWN ENTITIES and DOCUMENT TITLES lists above.
2. "from" and "to" must EXACTLY match a name from the lists.
3. CRITICAL: "label" MUST be written in the SAME LANGUAGE as the manuscript text below. If the text is in English, labels must be in English. If in Spanish, labels must be in Spanish. Do NOT mix languages.
4. Maximum 20 relationships per response.
5. Focus on the MOST IMPORTANT relationships, not trivial mentions.

TEXT:
${batchText}

Respond ONLY with a JSON array, no markdown, no explanation:
[{"from":"...","to":"...","label":"..."}]
Empty if none: []`
}

function parseRelationshipResponse(response: string): ExtractedRelationship[] {
    const jsonMatch = response.match(/\[[\s\S]*\]/)
    if (!jsonMatch) return []
    try {
        const parsed = JSON.parse(jsonMatch[0])
        if (!Array.isArray(parsed)) return []
        return parsed
            .filter((r: any) =>
                r.from && typeof r.from === 'string' &&
                r.to && typeof r.to === 'string' &&
                r.label && typeof r.label === 'string' &&
                r.from !== r.to
            )
            .map((r: any) => ({
                from: r.from.trim(),
                to: r.to.trim(),
                label: r.label.trim(),
            }))
    } catch {
        return []
    }
}

// Safe word limit per batch — ~1500 words keeps us well within
// the context window of most models (llama3.2 8K, GPT-4, etc.)
// while leaving room for the prompt (~200 words) and the response.
const BATCH_WORD_LIMIT = 1500

function countWords(text: string): number {
    return text.split(/\s+/).filter(w => w.length > 0).length
}

/**
 * Split a text into pieces of at most `limit` words, breaking at line boundaries when possible.
 * Without this a single long chapter became one oversized batch that overflowed the model's
 * context window (the prompt gets truncated and the reply is garbage or empty).
 */
function splitByWordLimit(text: string, limit: number): string[] {
    const parts: string[] = []
    let current: string[] = []
    let currentWords = 0
    const flush = () => {
        if (current.length > 0) {
            parts.push(current.join('\n'))
            current = []
            currentWords = 0
        }
    }
    for (const line of text.split('\n')) {
        const words = line.split(/\s+/).filter(w => w.length > 0)
        if (words.length === 0) continue
        if (words.length > limit) {
            flush()
            for (let i = 0; i < words.length; i += limit) {
                parts.push(words.slice(i, i + limit).join(' '))
            }
            continue
        }
        if (currentWords + words.length > limit) flush()
        current.push(line)
        currentWords += words.length
    }
    flush()
    return parts
}

/**
 * Main extraction function with batch processing and streaming progress
 */
export async function extractEntities(
    projectId: string,
    config: { baseUrl: string; model: string; systemPrompt: string; apiKey: string },
    onProgress: (progress: ExtractionProgress) => void
): Promise<ExtractionResult> {
    // === Phase 1: Collecting text ===
    onProgress({ phase: 'collecting', message: 'Leyendo documentos...', percent: 0 })

    const { projects, documents } = useEditorStore.getState()
    const project = projects.find(p => p.id === projectId)
    if (!project) throw new Error('Proyecto no encontrado.')

    const docIds = collectDocumentIds(project.binder)

    // Build doc chunks: [{title, text, words, docId}]
    interface DocChunk { title: string; text: string; words: number; docId: string }
    const docChunks: DocChunk[] = []

    for (let i = 0; i < docIds.length; i++) {
        const doc = documents.get(docIds[i])
        if (doc && doc.content) {
            const plain = getPlainText(doc.content).trim()
            if (plain.length > 0) {
                const pieces = countWords(plain) > BATCH_WORD_LIMIT
                    ? splitByWordLimit(plain, BATCH_WORD_LIMIT)
                    : [plain]
                for (const piece of pieces) {
                    docChunks.push({ title: doc.title, text: piece, words: countWords(piece), docId: docIds[i] })
                }
                onProgress({
                    phase: 'collecting',
                    message: `Leyendo: "${doc.title}"`,
                    percent: Math.round(((i + 1) / docIds.length) * 15),
                })
            }
        }
        await new Promise(r => setTimeout(r, 20))
    }

    if (docChunks.length === 0) {
        throw new Error('El proyecto no tiene contenido de texto. Escribí algo primero.')
    }

    // === Build batches by word count ===
    interface Batch { docs: string[]; docIds: string[]; text: string; wordCount: number }
    const batches: Batch[] = []
    let currentBatch: Batch = { docs: [], docIds: [], text: '', wordCount: 0 }

    for (const chunk of docChunks) {
        const docText = `--- ${chunk.title} ---\n${chunk.text}`
        const docWords = chunk.words
        // Start new batch if adding this doc would exceed the word limit
        if (currentBatch.wordCount + docWords > BATCH_WORD_LIMIT && currentBatch.docs.length > 0) {
            batches.push(currentBatch)
            currentBatch = { docs: [], docIds: [], text: '', wordCount: 0 }
        }
        currentBatch.docs.push(chunk.title)
        currentBatch.docIds.push(chunk.docId)
        currentBatch.text += (currentBatch.text ? '\n\n' : '') + docText
        currentBatch.wordCount += docWords
    }
    if (currentBatch.docs.length > 0) batches.push(currentBatch)

    const totalBatches = batches.length
    console.log(`[EntityExtractor] ${docChunks.length} documents → ${totalBatches} batches`)

    onProgress({
        phase: 'collecting',
        message: `${new Set(docChunks.map(c => c.docId)).size} documentos → ${totalBatches} lote${totalBatches > 1 ? 's' : ''} para analizar`,
        percent: 15,
        totalBatches,
        totalWords: docChunks.reduce((sum, c) => sum + c.words, 0),
    })

    // Get existing entity names for dedup
    const existingEntities = useEntitiesStore.getState().getEntitiesByProject(projectId)
    const allFoundNames = new Set(existingEntities.map(e => e.name.toLowerCase().trim()))

    // === Phase 2: Process each batch with AI ===
    const allExtracted: ExtractedEntity[] = []
    // Track which docIds each entity was found in (for deterministic doc↔entity connections)
    const entitySourceDocs = new Map<string, string[]>() // entity name (lowercase) → docIds[]
    let totalSkipped = 0
    const batchTimes: number[] = []  // track seconds per batch for ETA

    for (let b = 0; b < totalBatches; b++) {
        const batchStart = Date.now()
        const batch = batches[b]
        const batchLabel = `Lote ${b + 1}/${totalBatches}`
        const batchDocs = batch.docs.join(', ')

        // Calculate ETA from average batch time
        const avgBatchTime = batchTimes.length > 0
            ? batchTimes.reduce((a, b) => a + b, 0) / batchTimes.length
            : 0
        const remainingBatches = totalBatches - b
        const etaSeconds = batchTimes.length > 0
            ? Math.round(avgBatchTime * remainingBatches)
            : undefined

        // Build prompt with already found names to avoid repeats across batches
        const prompt = buildBatchPrompt(batch.text, [...allFoundNames])

        onProgress({
            phase: 'analyzing',
            message: `${batchLabel}: ${batchDocs}`,
            percent: 15 + Math.round(((b) / totalBatches) * 70),
            batchInfo: batchLabel,
            currentBatch: b + 1,
            totalBatches,
            entitiesFound: allExtracted.length,
            etaSeconds,
            aiResponseSoFar: '',
        })

        // Stream the AI response
        let fullResponse = ''
        try {
            for await (const chunk of streamChat(
                [{ role: 'user', content: prompt }],
                config
            )) {
                fullResponse += chunk
                onProgress({
                    phase: 'analyzing',
                    message: `${batchLabel}: IA analizando...`,
                    percent: 15 + Math.round(((b + 0.5) / totalBatches) * 70),
                    batchInfo: batchLabel,
                    currentBatch: b + 1,
                    totalBatches,
                    entitiesFound: allExtracted.length,
                    etaSeconds,
                    aiResponseSoFar: fullResponse,
                })
            }
        } catch (err: any) {
            console.log(`[EntityExtractor] Batch ${b + 1} AI error:`, err)
            continue
        }

        // Track batch time
        batchTimes.push((Date.now() - batchStart) / 1000)

        console.log(`[EntityExtractor] Batch ${b + 1} response (${fullResponse.length} chars):`, fullResponse.substring(0, 200))

        // Parse and deduplicate this batch
        const batchEntities = parseAIResponse(fullResponse)

        for (const entity of batchEntities) {
            const normalized = entity.name.toLowerCase().trim()
            if (allFoundNames.has(normalized)) {
                totalSkipped++
                // Even for duplicates, track that this entity also appears in these docs
                const existing = entitySourceDocs.get(normalized) || []
                for (const docId of batch.docIds) {
                    if (!existing.includes(docId)) existing.push(docId)
                }
                entitySourceDocs.set(normalized, existing)
                continue
            }
            allFoundNames.add(normalized)
            allExtracted.push(entity)
            // Track source docs for this new entity
            entitySourceDocs.set(normalized, [...batch.docIds])
        }

        console.log(`[EntityExtractor] Batch ${b + 1}: ${batchEntities.length} parsed, ${allExtracted.length} unique total`)
    }

    // === Phase 3: Create entities in store ===
    onProgress({
        phase: 'creating',
        message: `Creando ${allExtracted.length} entidades...`,
        percent: 75,
    })

    const { addEntity } = useEntitiesStore.getState()
    const created: ExtractedEntity[] = []

    for (let i = 0; i < allExtracted.length; i++) {
        const entity = allExtracted[i]
        try {
            addEntity({
                name: entity.name,
                type: entity.type,
                description: entity.description,
                notes: '',
                projectId,
            })
            created.push(entity)
            onProgress({
                phase: 'creating',
                message: `Creando: "${entity.name}" (${entity.type})`,
                percent: 75 + Math.round(((i + 1) / allExtracted.length) * 10),
            })
        } catch (err: any) {
            console.log(`[EntityExtractor] Failed: "${entity.name}":`, err)
        }
    }

    // === Phase 4: Create deterministic doc↔entity connections ===
    onProgress({
        phase: 'relationships',
        message: 'Creando relaciones doc↔entidad...',
        percent: 85,
    })

    let connectionsCreated = 0
    const { addConnection } = useEditorStore.getState()

    // Build entity name → ID mapping from store (includes just-created entities)
    const allEntities = useEntitiesStore.getState().getEntitiesByProject(projectId)
    const entityNameMap = new Map<string, string>() // lowercase name → entity ID
    for (const e of allEntities) {
        entityNameMap.set(e.name.toLowerCase().trim(), e.id)
    }

    // Detect text language from the first batch for dynamic labels
    const detectedLang = detectTextLanguage(batches[0]?.text || '')
    const appearsInLabel = detectedLang === 'es' ? 'aparece en' : 'appears in'
    console.log(`[EntityExtractor] Detected text language: ${detectedLang}`)

    // Auto-create doc↔entity connections
    // This is deterministic — we know exactly which docs each entity appeared in
    for (const [entityNameLower, sourceDocIds] of entitySourceDocs.entries()) {
        const entityId = entityNameMap.get(entityNameLower)
        if (!entityId) continue

        for (const docId of sourceDocIds) {
            addConnection(projectId, docId, entityId, appearsInLabel, '#8b5cf6') // purple: doc↔entity
            connectionsCreated++
        }
    }

    console.log(`[EntityExtractor] Created ${connectionsCreated} deterministic doc↔entity connections`)

    // === Phase 5: AI-detected relationships (entity↔entity, doc↔doc) ===
    onProgress({
        phase: 'relationships',
        message: 'Detectando relaciones entre entidades...',
        percent: 88,
    })

    // Build doc name → ID mapping
    const docNameMap = new Map<string, string>() // lowercase title → doc ID
    for (const chunk of docChunks) {
        docNameMap.set(chunk.title.toLowerCase().trim(), chunk.docId)
    }

    const entityNames = allEntities.map(e => e.name)
    const docTitlesForPrompt = [...new Set(docChunks.map(c => c.title))]

    // Reuse the same batches from entity extraction for relationship detection
    const relBatchTimes: number[] = []

    for (let b = 0; b < totalBatches; b++) {
        const batchStart = Date.now()
        const batch = batches[b]
        const batchLabel = `Relaciones ${b + 1}/${totalBatches}`

        const avgTime = relBatchTimes.length > 0
            ? relBatchTimes.reduce((a, b) => a + b, 0) / relBatchTimes.length
            : 0
        const etaSeconds = relBatchTimes.length > 0
            ? Math.round(avgTime * (totalBatches - b))
            : undefined

        onProgress({
            phase: 'relationships',
            message: `${batchLabel}: analizando relaciones...`,
            percent: 85 + Math.round(((b) / totalBatches) * 13),
            batchInfo: batchLabel,
            currentBatch: b + 1,
            totalBatches,
            etaSeconds,
        })

        const prompt = buildRelationshipPrompt(batch.text, entityNames, docTitlesForPrompt)

        let fullResponse = ''
        try {
            for await (const chunk of streamChat(
                [{ role: 'user', content: prompt }],
                config
            )) {
                fullResponse += chunk
            }
        } catch (err: any) {
            console.log(`[EntityExtractor] Relationship batch ${b + 1} error:`, err)
            continue
        }

        relBatchTimes.push((Date.now() - batchStart) / 1000)

        const relationships = parseRelationshipResponse(fullResponse)
        console.log(`[EntityExtractor] Relationship batch ${b + 1}: ${relationships.length} relationships`)

        // Create connections
        for (const rel of relationships) {
            const fromLower = rel.from.toLowerCase().trim()
            const toLower = rel.to.toLowerCase().trim()

            // Resolve IDs: check entities first, then documents
            const fromId = entityNameMap.get(fromLower) || docNameMap.get(fromLower)
            const toId = entityNameMap.get(toLower) || docNameMap.get(toLower)

            if (fromId && toId && fromId !== toId) {
                // Determine color based on relationship type
                const fromIsEntity = entityNameMap.has(fromLower)
                const toIsEntity = entityNameMap.has(toLower)
                let color = '#8b5cf6' // default purple
                if (fromIsEntity && toIsEntity) color = '#f59e0b'  // entity↔entity: amber
                if (!fromIsEntity && !toIsEntity) color = '#3b82f6' // doc↔doc: blue

                addConnection(projectId, fromId, toId, rel.label, color)
                connectionsCreated++
            }
        }
    }

    // === Done ===
    const entityMsg = created.length > 0
        ? `${created.length} entidades`
        : totalSkipped > 0
            ? `${totalSkipped} ya existían`
            : 'sin entidades nuevas'

    const relMsg = `, ${connectionsCreated} relaciones`

    const msg = `✨ ${entityMsg}${relMsg}`

    onProgress({ phase: 'done', message: msg, percent: 100 })

    return { entities: created, skippedDuplicates: totalSkipped, connectionsCreated }
}
