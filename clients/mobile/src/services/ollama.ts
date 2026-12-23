import { debugLog } from '../utils/debug'
import { useProfileStore } from '../stores/profile'
/**
 * Ollama Client Service for Mobile
 * Handles communication with Ollama API for AI chat
 *
 * Calls the configured Ollama endpoint directly (local instance or
 * ollama.com with an API key).
 */

/**
 * Detect if running on a mobile device (Android, iOS, etc.)
 * Uses User-Agent detection as it's more reliable for this use case
 */
export function isMobileDevice(): boolean {
    if (typeof navigator === 'undefined') return false
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
}

/**
 * Check if URL points to localhost (will fail on mobile devices)
 */
export function isLocalhostUrl(url: string): boolean {
    try {
        const parsed = new URL(url)
        const host = parsed.hostname.toLowerCase()
        return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0'
    } catch {
        return url.includes('localhost') || url.includes('127.0.0.1')
    }
}

/**
 * Determine if we should block the connection attempt
 * Returns error message if blocked, null if OK to proceed
 */
export function shouldBlockConnection(url: string): string | null {
    // On mobile web + localhost = will fail
    if (isMobileDevice() && isLocalhostUrl(url)) {
        return 'MOBILE_LOCALHOST'
    }

    return null
}

interface Message {
    role: 'user' | 'assistant' | 'system'
    content: string
}

interface OllamaStreamResponse {
    model: string
    created_at: string
    message: {
        role: string
        content: string
    }
    done: boolean
}

interface OllamaConfig {
    baseUrl: string
    model: string
    systemPrompt: string
    apiKey?: string
}

/**
 * Build headers for Ollama request
 */
function buildHeaders(apiKey?: string): Record<string, string> {
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
    }

    if (apiKey) {
        headers['Authorization'] = `Bearer ${apiKey}`
    }

    return headers
}

/**
 * Send a message to Ollama and get streaming response
 */
export async function* streamChat(
    messages: Message[],
    config: OllamaConfig
): AsyncGenerator<string, void, unknown> {
    // Single choke point for every AI feature (they all end up here),
    // local Ollama included: nothing runs unless the user turned the AI toggle on.
    if (!useProfileStore.getState().aiEnabled) {
        throw new Error('AI_DISABLED')
    }

    const { baseUrl, model, systemPrompt, apiKey } = config

    debugLog('🔧 streamChat config:', {
        baseUrl,
        model,
        hasApiKey: !!apiKey,
    })

    const allMessages: Message[] = [
        { role: 'system', content: systemPrompt },
        ...messages
    ]

    try {
        // Direct call to the configured Ollama endpoint (local or cloud w/ API key)
        const headers = buildHeaders(apiKey)
        const url = `${baseUrl}/api/chat`
        debugLog('🖥️ Direct call to:', url)

        const response = await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                model,
                messages: allMessages,
                stream: true,
            }),
        })

        if (!response.ok) {
            const error = await response.text()
            throw new Error(`Ollama error: ${response.status} - ${error}`)
        }

        const reader = response.body?.getReader()
        if (!reader) {
            throw new Error('No response body')
        }

        const decoder = new TextDecoder()

        while (true) {
            const { done, value } = await reader.read()
            if (done) break

            const chunk = decoder.decode(value, { stream: true })
            const lines = chunk.split('\n').filter(line => line.trim())

            for (const line of lines) {
                try {
                    const json: OllamaStreamResponse = JSON.parse(line)
                    if (json.message?.content) {
                        yield json.message.content
                    }
                } catch {
                    // Skip invalid JSON lines
                }
            }
        }
    } catch (error) {
        if (error instanceof Error) {
            throw new Error(`Failed to connect to Ollama: ${error.message}`)
        }
        throw error
    }
}

/**
 * Send a message and get complete response (non-streaming)
 */
export async function sendChat(
    messages: Message[],
    config: OllamaConfig
): Promise<string> {
    let fullResponse = ''

    for await (const chunk of streamChat(messages, config)) {
        fullResponse += chunk
    }

    return fullResponse
}

/**
 * Check if Ollama is available
 */
export async function checkConnection(baseUrl: string, apiKey?: string): Promise<boolean> {
    try {
        const url = `${baseUrl}/api/tags`
        const headers = buildHeaders(apiKey)
        const response = await fetch(url, { method: 'GET', headers })
        return response.ok
    } catch {
        return false
    }
}

/**
 * Get available models from Ollama
 */
export async function getModels(baseUrl: string, apiKey?: string): Promise<string[]> {
    try {
        const url = `${baseUrl}/api/tags`
        const headers = buildHeaders(apiKey)
        const response = await fetch(url, { headers })

        if (!response.ok) return []

        const data = await response.json()
        return data.models?.map((m: { name: string }) => m.name) || []
    } catch {
        return []
    }
}
