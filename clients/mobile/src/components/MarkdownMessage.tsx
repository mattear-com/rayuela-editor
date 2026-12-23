import { useState, useMemo } from 'react'
import { marked } from 'marked'
import { ChevronDown, ChevronRight, Brain } from 'lucide-react'
import DOMPurify from 'dompurify'
import { useTranslation } from 'react-i18next'

interface MarkdownMessageProps {
    content: string
}

// Configure marked for safe rendering
marked.setOptions({
    breaks: true,  // Convert \n to <br>
    gfm: true,     // GitHub Flavored Markdown
})

/**
 * Parse content to separate thinking blocks from regular content
 */
function parseThinkingBlocks(content: string): Array<{ type: 'text' | 'thinking', content: string }> {
    const blocks: Array<{ type: 'text' | 'thinking', content: string }> = []

    // Match <think>...</think> or <thinking>...</thinking> blocks
    const thinkPattern = /<(think|thinking)>([\s\S]*?)<\/\1>/gi
    let lastIndex = 0
    let match

    while ((match = thinkPattern.exec(content)) !== null) {
        // Add text before thinking block
        if (match.index > lastIndex) {
            const textBefore = content.substring(lastIndex, match.index).trim()
            if (textBefore) {
                blocks.push({ type: 'text', content: textBefore })
            }
        }

        // Add thinking block
        const thinkContent = match[2].trim()
        if (thinkContent) {
            blocks.push({ type: 'thinking', content: thinkContent })
        }

        lastIndex = match.index + match[0].length
    }

    // Add remaining text after last thinking block
    if (lastIndex < content.length) {
        const remainingText = content.substring(lastIndex).trim()
        if (remainingText) {
            blocks.push({ type: 'text', content: remainingText })
        }
    }

    // If no blocks found, return original content as text
    if (blocks.length === 0 && content.trim()) {
        blocks.push({ type: 'text', content: content })
    }

    return blocks
}

/**
 * Collapsible thinking block component
 */
function ThinkingBlock({ content }: { content: string }) {
    const { t } = useTranslation()
    const [isExpanded, setIsExpanded] = useState(false)

    // Render markdown inside thinking block too
    const html = useMemo(() => {
        const rawHtml = marked.parse(content) as string
        return DOMPurify.sanitize(rawHtml)
    }, [content])

    return (
        <div className="ai-thinking-block">
            <button
                className="ai-thinking-toggle"
                onClick={() => setIsExpanded(!isExpanded)}
            >
                {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <Brain size={14} />
                <span>{t('ai.thinking')}</span>
            </button>
            {isExpanded && (
                <div
                    className="ai-thinking-content markdown-content"
                    dangerouslySetInnerHTML={{ __html: html }}
                />
            )}
        </div>
    )
}

/**
 * Render markdown content with support for collapsible thinking blocks
 */
export function MarkdownMessage({ content }: MarkdownMessageProps) {
    const blocks = useMemo(() => parseThinkingBlocks(content), [content])

    return (
        <div className="ai-markdown-message">
            {blocks.map((block, index) => {
                if (block.type === 'thinking') {
                    return <ThinkingBlock key={index} content={block.content} />
                }

                // Render regular markdown
                const html = DOMPurify.sanitize(marked.parse(block.content) as string)
                return (
                    <div
                        key={index}
                        className="markdown-content"
                        dangerouslySetInnerHTML={{ __html: html }}
                    />
                )
            })}
        </div>
    )
}
