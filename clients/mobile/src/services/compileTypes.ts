/**
 * Compile Types — Shared type definitions for the compilation pipeline
 */
import type { ProjectMetadata } from '../stores/editor'

export interface CompileOptions {
    title: string
    includeTitle?: boolean
    pageNumbers?: boolean
    fontSize?: number
    lineHeight?: number
    fontFamily?: 'serif' | 'sans-serif' | 'monospace'  // Font family for EPUB content
    metadata?: ProjectMetadata  // Book metadata for EPUB
    // Advanced formatting options
    headingAlignment?: {
        h1?: 'left' | 'center' | 'right'
        h2?: 'left' | 'center' | 'right'
        h3?: 'left' | 'center' | 'right'
    }
    headingSize?: {
        h1?: 'small' | 'medium' | 'large'
        h2?: 'small' | 'medium' | 'large'
        h3?: 'small' | 'medium' | 'large'
    }
    headingStyle?: {
        h1?: { bold?: boolean; italic?: boolean; underline?: boolean }
        h2?: { bold?: boolean; italic?: boolean; underline?: boolean }
        h3?: { bold?: boolean; italic?: boolean; underline?: boolean }
    }
    dropCaps?: 'none' | 'simple' | 'fancy' | 'block' | 'outline'  // Drop cap styles
    dropCapLines?: 2 | 3 | 4 | 5  // Number of lines the drop cap spans
    imageAlignment?: 'left' | 'center' | 'right'  // Image alignment in EPUB
    textSpacing?: 'compact' | 'normal' | 'spacious'  // Line height/spacing
    paragraphIndent?: 'none' | 'small' | 'large'  // Paragraph indentation
    textJustify?: 'left' | 'justify' | 'center'  // Text justification
    paragraphSpacing?: 'none' | 'normal' | 'large'  // Spacing between paragraphs
    chapterBreak?: boolean  // Page break before each chapter
    includeDocTitles?: boolean  // Include document names as headings (default: false)
    sectionOrnament?: 'none' | 'asterisk' | 'fleuron' | 'dinkus' | 'line'  // Ornament between sections (*, ❧, ⁂, ---) 
    tocTitle?: string  // Custom title for Table of Contents (default: "Table of Contents")
    // Advanced PDF/Word features
    generateToc?: boolean  // Generate Table of Contents
    tocDepth?: 1 | 2 | 3  // TOC heading depth (H1 only, H1-H2, or H1-H3)
    margins?: {
        top?: number  // mm
        bottom?: number  // mm
        left?: number  // mm
        right?: number  // mm
        gutter?: number  // mm - extra margin for binding
    }
    pageSize?: 'a4' | 'letter' | 'a5'  // Page size
    mirrorMargins?: boolean  // Mirror margins for print (left/right pages)
    headerTemplate?: string  // e.g., "{title}" or "{author} - {chapter}"
    footerTemplate?: string  // e.g., "{pageNumber}" or "Page {pageNumber}"
    headerStartPage?: number  // Page to start headers (default: 2, after title)
    firstParagraphDropCap?: boolean  // Only apply drop cap to first paragraph of each chapter
}

export interface ContentElement {
    type: 'text' | 'image' | 'code' | 'math' | 'audio' | 'list-item' | 'blockquote' | 'heading' | 'table'
    content: string // text content, image src, code text, etc.
    width?: number
    height?: number
    language?: string // for code blocks
    level?: number // for headings (1-6) or list nesting
    listType?: 'bullet' | 'number' // for list items
    listIndex?: number // 1-based position for numbered list items
    formula?: string // for math blocks (raw LaTeX)
    alignment?: 'left' | 'center' | 'right' | 'justify' // text alignment from style
    runs?: InlineRun[] // inline formatting runs (bold, italic, color)
    // Table support
    rows?: TableRowData[]
    caption?: string  // for images (alt/title text)
}

/** Table row data for structured table export */
export interface TableRowData {
    cells: TableCellData[]
    isHeader?: boolean
}

/** Table cell data */
export interface TableCellData {
    content: string
    runs?: InlineRun[]
    colspan?: number
    rowspan?: number
    isHeader?: boolean
    alignment?: 'left' | 'center' | 'right' | 'justify'
}

/** Inline formatting run for preserving bold/italic/color in exports */
export interface InlineRun {
    text: string
    bold?: boolean
    italic?: boolean
    underline?: boolean
    strikethrough?: boolean
    color?: string
}
