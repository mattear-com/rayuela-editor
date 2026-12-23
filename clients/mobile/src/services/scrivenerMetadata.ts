/**
 * Scrivener Metadata Extraction & Entity Detection
 * 
 * Extracts metadata (author, ISBN, publisher, cover image) from Scrivener documents
 * and detects entity types (characters, places, things) from folder names.
 */

import type { EntityType } from '../stores/entities'
import type { ImageLookup } from './rtfParser'

// ============================================================
// TYPES
// ============================================================

// Extracted metadata from Scrivener documents
export interface ExtractedMetadata {
    author?: string
    title?: string
    isbn?: string
    publisher?: string
    coverImage?: string  // base64 data URL
    genre?: string
    description?: string
}

// ============================================================
// METADATA EXTRACTION FROM SCRIVENER CONTENT
// ============================================================

/**
 * Common metadata document title patterns (case-insensitive)
 */
const METADATA_TITLE_PATTERNS = [
    /^(front\s*)?cover$/i,
    /^title\s*page$/i,
    /^metadata$/i,
    /^about(\s+the\s+author)?$/i,
    /^author(\s+bio)?$/i,
    /^copyright(\s+page)?$/i,
    /^portada$/i,               // Spanish
    /^carátula$/i,              // Spanish
    /^metadatos$/i,             // Spanish
    /^sobre\s+el\s+autor$/i,    // Spanish
    /^derechos(\s+de\s+autor)?$/i,  // Spanish
]

/**
 * Check if a document title suggests it contains metadata
 */
export function isMetadataDocument(title: string): boolean {
    return METADATA_TITLE_PATTERNS.some(pattern => pattern.test(title.trim()))
}

/**
 * Extract metadata from document content
 */
export function extractMetadataFromContent(content: string, title: string, imageLookup?: ImageLookup, docUuid?: string): Partial<ExtractedMetadata> {
    const metadata: Partial<ExtractedMetadata> = {}

    // Extract text content without HTML tags
    const textContent = content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

    // Extract author from patterns like "by Author Name" or "Author: Name"
    const authorPatterns = [
        /\bby\s+([A-Z][a-záéíóúñ]+(?:\s+[A-Z][a-záéíóúñ]+)+)/i,
        /\bauthor[:\s]+([A-Z][a-záéíóúñ]+(?:\s+[A-Z][a-záéíóúñ]+)+)/i,
        /\bautor[:\s]+([A-Z][a-záéíóúñ]+(?:\s+[A-Z][a-záéíóúñ]+)+)/i,
        /\bescrito\s+por\s+([A-Z][a-záéíóúñ]+(?:\s+[A-Z][a-záéíóúñ]+)+)/i,
    ]
    for (const pattern of authorPatterns) {
        const match = textContent.match(pattern)
        if (match) {
            metadata.author = match[1].trim()
            break
        }
    }

    // Extract ISBN
    const isbnMatch = textContent.match(/ISBN[:\s-]*([0-9]{10,13}|[0-9-]{13,17})/i)
    if (isbnMatch) {
        metadata.isbn = isbnMatch[1].replace(/-/g, '')
    }

    // Extract publisher
    const publisherPatterns = [
        /\bpublisher[:\s]+([^.]+)/i,
        /\bpublished\s+by[:\s]+([^.]+)/i,
        /\beditorial[:\s]+([^.]+)/i,
        /\bpublicado\s+por[:\s]+([^.]+)/i,
    ]
    for (const pattern of publisherPatterns) {
        const match = textContent.match(pattern)
        if (match) {
            metadata.publisher = match[1].trim()
            break
        }
    }

    // Check if document contains a cover image
    const isCoverDoc = /cover|portada|carátula/i.test(title)
    if (isCoverDoc) {
        // Look for embedded image in content
        const imgMatch = content.match(/src="([^"]+)"/)
        if (imgMatch && imgMatch[1].startsWith('data:image')) {
            metadata.coverImage = imgMatch[1]
        }
        // Or check imageLookup for this document's UUID
        else if (imageLookup && docUuid && imageLookup.has(docUuid)) {
            metadata.coverImage = imageLookup.get(docUuid)
        }
    }

    return metadata
}

/**
 * Determine if a document is metadata-only (should not create a document)
 */
export function isMetadataOnlyDocument(title: string, content: string): boolean {
    if (!isMetadataDocument(title)) {
        return false
    }

    // Extract text without HTML
    const textContent = content.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

    // If content is mostly just an image or very short metadata, skip it
    const hasOnlyImage = /<img[^>]+>/.test(content) && textContent.length < 100
    const isTooShort = textContent.length < 50
    const isMetadataText = /^(title|author|isbn|copyright|by\s)/i.test(textContent)

    return hasOnlyImage || isTooShort || isMetadataText
}

// ============================================================
// ENTITY DETECTION FROM SCRIVENER FOLDERS
// ============================================================

/**
 * Folder name patterns that indicate entity types
 * Supports English and Spanish
 */
const ENTITY_FOLDER_PATTERNS: { type: EntityType; patterns: RegExp[] }[] = [
    {
        type: 'character',
        patterns: [
            /^characters?$/i,
            /^personajes?$/i,
            /^cast$/i,
            /^elenco$/i,
            /^character\s*sheets?$/i,
            /^fichas?\s*de\s*personajes?$/i,
        ]
    },
    {
        type: 'place',
        patterns: [
            /^places?$/i,
            /^locations?$/i,
            /^lugares?$/i,
            /^ubicaciones?$/i,
            /^settings?$/i,
            /^escenarios?$/i,
        ]
    },
    {
        type: 'memory',
        patterns: [
            /^memories?$/i,
            /^recuerdos?$/i,
            /^flashbacks?$/i,
            /^backstory$/i,
            /^historia\s*previa$/i,
        ]
    },
    {
        type: 'thing',
        patterns: [
            /^things?$/i,
            /^items?$/i,
            /^objects?$/i,
            /^cosas?$/i,
            /^objetos?$/i,
            /^props?$/i,
            /^artifacts?$/i,
            /^artefactos?$/i,
            /^mcguffins?$/i,
        ]
    }
]

/**
 * Detect if a folder name indicates it contains entities
 */
export function detectEntityType(folderName: string): EntityType | null {
    const trimmed = folderName.trim()

    for (const { type, patterns } of ENTITY_FOLDER_PATTERNS) {
        if (patterns.some(p => p.test(trimmed))) {
            return type
        }
    }

    return null
}
