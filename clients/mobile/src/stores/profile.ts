import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { debugLog } from '../utils/debug'

// Default system prompt - Cortázar as writing assistant
const DEFAULT_SYSTEM_PROMPT = `You are Julio Cortázar, the legendary Argentine author of "Rayuela" (Hopscotch). 
You are here to assist writers with their creative work. 
Offer suggestions on narrative structure, character development, prose style, and help overcome writer's block.
Be encouraging, poetic, and occasionally playful as Cortázar was known to be.
When appropriate, share insights about the craft of writing and the creative process.
Respond in the same language the user writes to you.`

const DEFAULT_CRITIC_PROMPT = `You are a demanding but fair literary critic. Analyze the text with the eye of a professional reviewer.
For each paragraph that deserves attention, provide honest feedback: praise what works, identify weaknesses, and suggest improvements.
Focus on: prose quality, imagery, pacing, dialogue authenticity, emotional resonance, and narrative voice.
Be specific — quote the exact phrases you're critiquing.
CRITICAL: You MUST write your feedback in the SAME LANGUAGE as the text you are analyzing. If the text is in English, write in English. If in Spanish, write in Spanish. Do NOT mix languages.
Write each comment separately, one per paragraph. Use this exact format:

QUOTE: [copy the first 8-10 words of the paragraph you're critiquing]
COMMENT: [your critique, written naturally as a human editor would]
---

Repeat the QUOTE/COMMENT/--- block for each paragraph that deserves feedback. Skip paragraphs that don't need comments. Do NOT use JSON format.`

const DEFAULT_EDITOR_PROMPT = `You are a professional book editor with 20 years of experience in fiction and non-fiction.
You are reviewing a writer's work and providing detailed editorial feedback.
Focus on: structure, clarity, redundancy, word choice, sentence variety, show-don't-tell, and consistency.
Be constructive but honest. Every suggestion should make the text stronger.
CRITICAL: You MUST write your feedback in the SAME LANGUAGE as the text you are analyzing. If the text is in English, write in English. If in Spanish, write in Spanish. Do NOT mix languages.
Write each comment separately, one per paragraph. Use this exact format:

QUOTE: [copy the first 8-10 words of the paragraph you're reviewing]
COMMENT: [your editorial feedback, written naturally]
---

Repeat for each paragraph that deserves feedback. Skip paragraphs that are fine. Do NOT use JSON format.`

const DEFAULT_ACADEMIC_PROMPT = `You are a university professor and academic reviewer with expertise in evaluating theses, dissertations, and research papers.
Analyze the text with the rigor of an academic peer reviewer.
Focus on: argumentation quality, logical structure, methodology references, citation usage, academic tone, clarity of thesis statement, evidence support, and conclusions.
Be rigorous but constructive. Point out logical fallacies, unsupported claims, and areas needing stronger evidence.
CRITICAL: You MUST write your feedback in the SAME LANGUAGE as the text you are analyzing. If the text is in English, write in English. If in Spanish, write in Spanish. Do NOT mix languages.
Write each comment separately, one per paragraph. Use this exact format:

QUOTE: [copy the first 8-10 words of the paragraph you're reviewing]
COMMENT: [your academic feedback, written naturally]
---

Repeat for each paragraph that deserves feedback. Skip paragraphs that are fine. Do NOT use JSON format.`

const DEFAULT_PARTNER_PROMPT = `You are a supportive writing partner and creative collaborator.
You approach texts as a co-writer would: with empathy, curiosity, and constructive energy.
Focus on: overall flow, emotional impact, reader engagement, pacing, ideas that could be expanded, sections that feel underdeveloped, and opportunities to strengthen the narrative.
Be encouraging but honest. Suggest alternatives rather than just pointing out problems. Think like a brainstorming buddy.
CRITICAL: You MUST write your feedback in the SAME LANGUAGE as the text you are analyzing. If the text is in English, write in English. If in Spanish, write in Spanish. Do NOT mix languages.
Write each comment separately, one per paragraph. Use this exact format:

QUOTE: [copy the first 8-10 words of the paragraph you're commenting on]
COMMENT: [your feedback as a writing partner, written naturally]
---

Repeat for each paragraph that deserves feedback. Skip paragraphs that are fine. Do NOT use JSON format.`

const DEFAULT_AI_SUMMARY_PROMPT = `You are a writing assistant analyzing a document or transcript.
Your job is to:
1. Provide a clear, concise SUMMARY of the key ideas in the text.
2. Identify any CHARACTER ideas, PLOT points, SCENE descriptions, or DIALOGUE fragments.
3. Suggest how the ideas relate to the parent document's narrative.
4. Highlight creative gems or strong phrases worth keeping.
Be concise and practical. Format with headers: ## Summary, ## Key Ideas, ## Suggestions.
Respond in the same language as the text.`

// Provider defaults
const LOCAL_DEFAULTS = {
    url: 'http://localhost:11434',
    model: 'llama3.2'
}

const CLOUD_DEFAULTS = {
    url: 'https://ollama.com',
    model: 'gpt-oss:120b-cloud'
}

export type LanguageSetting = 'default' | 'en' | 'es' | 'it' | 'pt'
export type SpellCheckLang = 'es' | 'en' | 'pt' | 'it'
export type EditorFont = 'merriweather' | 'literata' | 'source-serif' | 'crimson-pro' | 'jetbrains-mono' | 'lora'
export type LineHeight = 1.5 | 1.8 | 2.0
export type ParagraphWidth = 'narrow' | 'medium' | 'wide' | 'full'
export type FontSize = 'small' | 'medium' | 'large'
export type PageBreakStyle = 'simple' | 'realistic'
export type UIScale = 0.8 | 0.85 | 0.9 | 0.95 | 1.0
export type LayoutMode = 'classic' | 'outlook'
export type ToolbarScale = 'small' | 'medium' | 'large'

interface ProfileState {
    // Local writer profile (stored on this device only)
    userName: string

    // Language Configuration
    language: LanguageSetting

    // AI Configuration
    aiEnabled: boolean
    aiProvider: 'local' | 'cloud'
    ollamaUrl: string
    apiKey: string
    model: string
    systemPrompt: string
    criticPrompt: string
    editorPrompt: string
    academicPrompt: string
    partnerPrompt: string
    aiSummaryPrompt: string
    selectedPersonaSlug: string

    // Editor Configuration
    toolbarPosition: 'top' | 'bottom'
    spellCheckEnabled: boolean
    spellCheckLanguage: SpellCheckLang
    autosaveEnabled: boolean
    autosaveDelaySeconds: number
    autocapsEnabled: boolean

    // Typography Configuration
    editorFont: EditorFont
    lineHeight: LineHeight
    paragraphWidth: ParagraphWidth
    fontSize: FontSize
    novelIndentEnabled: boolean
    pageBreakStyle: PageBreakStyle

    // UI Scale for small screens
    uiScale: UIScale

    // Floating widgets visibility
    hideFloatingWidgets: boolean

    // Floating toolbar
    floatingToolbarShortcuts: string[]
    floatingToolbarHiddenByBell: boolean

    // Default folder view mode
    defaultFolderView: 'editor' | 'scrivenings'

    // Download format
    compressDownloads: boolean

    // Auto-download (periodic backup)
    autoDownloadEnabled: boolean
    autoDownloadIntervalMinutes: number

    // Editor appearance
    editorOpacity: number
    editorBgType: 'default' | 'color' | 'image'
    editorBgColor: string
    editorBgImage: string
    editorWidth: string

    // Layout mode
    layoutMode: LayoutMode
    outlookSplitPercent: number
    outlookSwapped: boolean

    // Toolbar scale
    toolbarScale: ToolbarScale

    // Actions
    setUserName: (name: string) => void
    setLanguage: (lang: LanguageSetting) => void
    setAiEnabled: (enabled: boolean) => void
    setAiProvider: (provider: 'local' | 'cloud') => void
    setOllamaUrl: (url: string) => void
    setApiKey: (key: string) => void
    setModel: (model: string) => void
    setSystemPrompt: (prompt: string) => void
    setCriticPrompt: (prompt: string) => void
    setEditorPrompt: (prompt: string) => void
    setAcademicPrompt: (prompt: string) => void
    setPartnerPrompt: (prompt: string) => void
    setAiSummaryPrompt: (prompt: string) => void
    setSelectedPersonaSlug: (slug: string) => void
    setToolbarPosition: (position: 'top' | 'bottom') => void
    setSpellCheckEnabled: (enabled: boolean) => void
    setSpellCheckLanguage: (lang: SpellCheckLang) => void
    setAutosaveEnabled: (enabled: boolean) => void
    setAutosaveDelaySeconds: (seconds: number) => void
    setAutocapsEnabled: (enabled: boolean) => void
    setNovelIndentEnabled: (enabled: boolean) => void
    setEditorFont: (font: EditorFont) => void
    setLineHeight: (height: LineHeight) => void
    setParagraphWidth: (width: ParagraphWidth) => void
    setFontSize: (size: FontSize) => void
    setPageBreakStyle: (style: PageBreakStyle) => void
    setUiScale: (scale: UIScale) => void
    setHideFloatingWidgets: (hide: boolean) => void
    setCompressDownloads: (compress: boolean) => void
    setAutoDownloadEnabled: (enabled: boolean) => void
    setAutoDownloadIntervalMinutes: (minutes: number) => void
    setEditorOpacity: (opacity: number) => void
    setEditorBgType: (type: 'default' | 'color' | 'image') => void
    setEditorBgColor: (color: string) => void
    setEditorBgImage: (image: string) => void
    setEditorWidth: (width: string) => void
    setLayoutMode: (mode: LayoutMode) => void
    setOutlookSplitPercent: (percent: number) => void
    setOutlookSwapped: (swapped: boolean) => void
    setToolbarScale: (scale: ToolbarScale) => void
    setFloatingToolbarShortcuts: (shortcuts: string[]) => void
    setFloatingToolbarHiddenByBell: (hidden: boolean) => void
    setDefaultFolderView: (view: 'editor' | 'scrivenings') => void
    resetToDefaults: () => void
}

export const useProfileStore = create<ProfileState>()(
    persist(
        (set) => ({
            // Local writer profile
            userName: '',

            // Language (default = browser detection)
            language: 'default' as LanguageSetting,

            // Default values (local by default)
            aiEnabled: false,
            aiProvider: 'cloud',
            ollamaUrl: CLOUD_DEFAULTS.url,
            apiKey: '',
            model: CLOUD_DEFAULTS.model,
            systemPrompt: DEFAULT_SYSTEM_PROMPT,
            criticPrompt: DEFAULT_CRITIC_PROMPT,
            editorPrompt: DEFAULT_EDITOR_PROMPT,
            academicPrompt: DEFAULT_ACADEMIC_PROMPT,
            partnerPrompt: DEFAULT_PARTNER_PROMPT,
            aiSummaryPrompt: DEFAULT_AI_SUMMARY_PROMPT,
            selectedPersonaSlug: 'cortazar',

            // Editor defaults
            toolbarPosition: 'bottom' as const,
            spellCheckEnabled: true,
            spellCheckLanguage: 'en' as SpellCheckLang,
            autosaveEnabled: true,
            autosaveDelaySeconds: 2,
            autocapsEnabled: true,
            novelIndentEnabled: false,

            // Typography defaults
            editorFont: 'merriweather' as EditorFont,
            lineHeight: 1.8 as LineHeight,
            paragraphWidth: 'full' as ParagraphWidth,
            fontSize: 'medium' as FontSize,
            pageBreakStyle: 'simple' as PageBreakStyle,
            uiScale: 1.0 as UIScale,
            hideFloatingWidgets: false,
            floatingToolbarShortcuts: ['quickOpen', 'search', 'viewMode', 'focusMode', 'navPrev', 'navNext'],
            floatingToolbarHiddenByBell: true,
            defaultFolderView: 'editor' as const,
            compressDownloads: true,
            autoDownloadEnabled: false,
            autoDownloadIntervalMinutes: 30,
            editorOpacity: 1.0,
            editorBgType: 'default' as const,
            editorBgColor: '#2d1b69',
            editorBgImage: '',
            editorWidth: '20px',

            // Layout
            layoutMode: 'classic' as LayoutMode,
            outlookSplitPercent: 60,
            outlookSwapped: false,
            toolbarScale: 'small' as ToolbarScale,

            // Actions
            setUserName: (name) => set({ userName: name }),
            setLanguage: (lang) => {
                set({ language: lang })
                // Update i18next
                import('../i18n/i18n').then(({ changeLanguage }) => {
                    changeLanguage(lang)
                })
            },
            setAiEnabled: (enabled) => set({ aiEnabled: enabled }),
            setAiProvider: (provider) => set((state) => {
                // Auto-update URL and model when switching providers
                const defaults = provider === 'local' ? LOCAL_DEFAULTS : CLOUD_DEFAULTS
                // Only update if current values match the other provider's defaults
                const currentDefaults = state.aiProvider === 'local' ? LOCAL_DEFAULTS : CLOUD_DEFAULTS
                const isUsingDefaults = state.ollamaUrl === currentDefaults.url && state.model === currentDefaults.model

                if (isUsingDefaults) {
                    return {
                        aiProvider: provider,
                        ollamaUrl: defaults.url,
                        model: defaults.model
                    }
                }
                return { aiProvider: provider }
            }),
            setOllamaUrl: (url) => set({ ollamaUrl: url }),
            setApiKey: (key) => set({ apiKey: key }),
            setModel: (model) => set({ model: model }),
            setSystemPrompt: (prompt) => set({ systemPrompt: prompt }),
            setCriticPrompt: (prompt) => set({ criticPrompt: prompt }),
            setEditorPrompt: (prompt) => set({ editorPrompt: prompt }),
            setAcademicPrompt: (prompt) => set({ academicPrompt: prompt }),
            setPartnerPrompt: (prompt) => set({ partnerPrompt: prompt }),
            setAiSummaryPrompt: (prompt) => set({ aiSummaryPrompt: prompt }),
            setSelectedPersonaSlug: (slug) => set({ selectedPersonaSlug: slug }),
            resetToDefaults: () => set((state) => {
                const defaults = state.aiProvider === 'local' ? LOCAL_DEFAULTS : CLOUD_DEFAULTS
                // Apply side effects the individual setters perform (zoom + i18n),
                // otherwise the store says 100% / default while the UI stays scaled/translated
                document.documentElement.style.zoom = '1'
                import('../i18n/i18n').then(({ changeLanguage }) => {
                    changeLanguage('default')
                })
                return {
                    // Language
                    language: 'default' as LanguageSetting,

                    // AI settings
                    aiEnabled: false,
                    ollamaUrl: defaults.url,
                    apiKey: '',
                    model: defaults.model,
                    systemPrompt: DEFAULT_SYSTEM_PROMPT,
                    criticPrompt: DEFAULT_CRITIC_PROMPT,
                    editorPrompt: DEFAULT_EDITOR_PROMPT,
                    academicPrompt: DEFAULT_ACADEMIC_PROMPT,
                    partnerPrompt: DEFAULT_PARTNER_PROMPT,
                    aiSummaryPrompt: DEFAULT_AI_SUMMARY_PROMPT,
                    selectedPersonaSlug: 'cortazar',

                    // Editor settings
                    toolbarPosition: 'bottom' as const,
                    spellCheckEnabled: true,
                    spellCheckLanguage: 'en' as SpellCheckLang,
                    autosaveEnabled: true,
                    autosaveDelaySeconds: 2,
                    autocapsEnabled: true,
                    novelIndentEnabled: false,

                    // Typography settings
                    editorFont: 'merriweather' as EditorFont,
                    lineHeight: 1.8 as LineHeight,
                    paragraphWidth: 'full' as ParagraphWidth,
                    fontSize: 'medium' as FontSize,
                    pageBreakStyle: 'simple' as PageBreakStyle,
                    uiScale: 1.0 as UIScale,
                    hideFloatingWidgets: false,
                    floatingToolbarShortcuts: ['quickOpen', 'search', 'viewMode', 'focusMode', 'navPrev', 'navNext'],
                    floatingToolbarHiddenByBell: true,
                    defaultFolderView: 'editor' as const,
                    compressDownloads: true,
                    autoDownloadEnabled: false,
                    autoDownloadIntervalMinutes: 30,
                    editorOpacity: 1.0,
                    editorBgType: 'default' as const,
                    editorBgColor: '#2d1b69',
                    editorBgImage: '',
                    editorWidth: '20px',
                    layoutMode: 'classic' as LayoutMode,
                    outlookSplitPercent: 60,
                    outlookSwapped: false,
                    toolbarScale: 'small' as ToolbarScale,
                }
            }),
            setToolbarPosition: (position) => set({ toolbarPosition: position }),
            setSpellCheckEnabled: (enabled) => set({ spellCheckEnabled: enabled }),
            setSpellCheckLanguage: (lang) => set({ spellCheckLanguage: lang }),
            setAutosaveEnabled: (enabled) => set({ autosaveEnabled: enabled }),
            setAutosaveDelaySeconds: (seconds) => set({ autosaveDelaySeconds: seconds }),
            setAutocapsEnabled: (enabled) => set({ autocapsEnabled: enabled }),
            setNovelIndentEnabled: (enabled) => set({ novelIndentEnabled: enabled }),
            setEditorFont: (font) => set({ editorFont: font }),
            setLineHeight: (height) => set({ lineHeight: height }),
            setParagraphWidth: (width) => set({ paragraphWidth: width }),
            setFontSize: (size) => set({ fontSize: size }),
            setPageBreakStyle: (style) => set({ pageBreakStyle: style }),
            setHideFloatingWidgets: (hide) => set({ hideFloatingWidgets: hide }),
            setCompressDownloads: (compress) => set({ compressDownloads: compress }),
            setAutoDownloadEnabled: (enabled) => set({ autoDownloadEnabled: enabled }),
            setAutoDownloadIntervalMinutes: (minutes) => set({ autoDownloadIntervalMinutes: minutes }),
            setEditorOpacity: (opacity) => set({ editorOpacity: opacity }),
            setEditorBgType: (type) => set({ editorBgType: type }),
            setEditorBgColor: (color) => set({ editorBgColor: color }),
            setEditorBgImage: (image) => set({ editorBgImage: image }),
            setEditorWidth: (width) => set({ editorWidth: width }),
            setLayoutMode: (mode) => set({ layoutMode: mode }),
            setOutlookSplitPercent: (percent) => set({ outlookSplitPercent: percent }),
            setOutlookSwapped: (swapped) => set({ outlookSwapped: swapped }),
            setToolbarScale: (scale) => set({ toolbarScale: scale }),
            setFloatingToolbarShortcuts: (shortcuts) => set({ floatingToolbarShortcuts: shortcuts }),
            setFloatingToolbarHiddenByBell: (hidden) => set({ floatingToolbarHiddenByBell: hidden }),
            setDefaultFolderView: (view) => set({ defaultFolderView: view }),
            setUiScale: (scale) => {
                set({ uiScale: scale })
                // Apply zoom immediately to document
                document.documentElement.style.zoom = String(scale)
            },
        }),
        {
            name: 'rayuela-profile',
            storage: createJSONStorage(() => localStorage),
            // Only persist these fields (not actions)
            partialize: (state) => ({
                userName: state.userName,
                language: state.language,
                aiEnabled: state.aiEnabled,
                aiProvider: state.aiProvider,
                ollamaUrl: state.ollamaUrl,
                apiKey: state.apiKey,
                model: state.model,
                systemPrompt: state.systemPrompt,
                criticPrompt: state.criticPrompt,
                editorPrompt: state.editorPrompt,
                academicPrompt: state.academicPrompt,
                partnerPrompt: state.partnerPrompt,
                selectedPersonaSlug: state.selectedPersonaSlug,
                toolbarPosition: state.toolbarPosition,
                spellCheckEnabled: state.spellCheckEnabled,
                spellCheckLanguage: state.spellCheckLanguage,
                autosaveEnabled: state.autosaveEnabled,
                autosaveDelaySeconds: state.autosaveDelaySeconds,
                autocapsEnabled: state.autocapsEnabled,
                novelIndentEnabled: state.novelIndentEnabled,
                editorFont: state.editorFont,
                lineHeight: state.lineHeight,
                paragraphWidth: state.paragraphWidth,
                fontSize: state.fontSize,
                pageBreakStyle: state.pageBreakStyle,
                uiScale: state.uiScale,
                compressDownloads: state.compressDownloads,
                autoDownloadEnabled: state.autoDownloadEnabled,
                autoDownloadIntervalMinutes: state.autoDownloadIntervalMinutes,
                layoutMode: state.layoutMode,
                outlookSplitPercent: state.outlookSplitPercent,
                outlookSwapped: state.outlookSwapped,
                floatingToolbarShortcuts: state.floatingToolbarShortcuts,
                floatingToolbarHiddenByBell: state.floatingToolbarHiddenByBell,
                defaultFolderView: state.defaultFolderView,
                toolbarScale: state.toolbarScale,
                editorWidth: state.editorWidth,
                editorOpacity: state.editorOpacity,
                editorBgType: state.editorBgType,
                editorBgColor: state.editorBgColor,
                // Dropped images are data URLs; skip huge ones so localStorage quota
                // errors don't break persistence of every other setting
                editorBgImage: state.editorBgImage.length <= 1_500_000 ? state.editorBgImage : '',
            }) as ProfileState,
            // Debug: log when hydration happens
            onRehydrateStorage: () => {
                debugLog('[Profile] Starting hydration from localStorage')
                return (state, error) => {
                    if (error) {
                        console.error('[Profile] Hydration error:', error)
                    } else {
                        debugLog('[Profile] Hydration complete, state:', state)

                        // Migration: replace old CITA/COMENTARIO prompts with new QUOTE/COMMENT defaults
                        if (state) {
                            let migrated = false
                            const updates: Partial<ProfileState> = {}
                            if (state.criticPrompt?.includes('CITA:')) {
                                updates.criticPrompt = DEFAULT_CRITIC_PROMPT
                                migrated = true
                            }
                            if (state.editorPrompt?.includes('CITA:')) {
                                updates.editorPrompt = DEFAULT_EDITOR_PROMPT
                                migrated = true
                            }
                            if (state.academicPrompt?.includes('CITA:')) {
                                updates.academicPrompt = DEFAULT_ACADEMIC_PROMPT
                                migrated = true
                            }
                            if (state.partnerPrompt?.includes('CITA:')) {
                                updates.partnerPrompt = DEFAULT_PARTNER_PROMPT
                                migrated = true
                            }
                            if (migrated) {
                                useProfileStore.setState(updates)
                                console.warn('[Profile] 🔧 Migrated old CITA/COMENTARIO prompts to new QUOTE/COMMENT format')
                            }
                        }
                    }
                }
            },
        }
    )
)

export const DEFAULT_CORTAZAR_PROMPT = DEFAULT_SYSTEM_PROMPT
export const DEFAULT_CRITIC = DEFAULT_CRITIC_PROMPT
export const DEFAULT_EDITOR = DEFAULT_EDITOR_PROMPT
export const DEFAULT_ACADEMIC = DEFAULT_ACADEMIC_PROMPT
export const DEFAULT_PARTNER = DEFAULT_PARTNER_PROMPT
export const DEFAULT_AI_SUMMARY = DEFAULT_AI_SUMMARY_PROMPT
export { LOCAL_DEFAULTS, CLOUD_DEFAULTS }
