/**
 * EpubPublishSheet — the last step before the file leaves the app:
 * a pre-publication checklist, the book details a store asks for, and the export.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronDown, Info, Loader2, X } from 'lucide-react'
import type { ProjectMetadata } from '../../../stores/editor'
import type { EpubBuildResult } from '../../../services/epubCompiler'
import { suggestEpubFilename } from '../../../services/epubCompiler'
import { canExportEpub, type PreflightIssue } from '../../../services/epubPreflight'

interface Props {
    metadata: Partial<ProjectMetadata>
    build: EpubBuildResult | null
    issues: PreflightIssue[]
    /** Language used when the book does not declare one */
    fallbackLanguage: string
    fallbackTitle: string
    exporting: boolean
    exportError: string | null
    savedAs: string | null
    onChange: (patch: Partial<ProjectMetadata>) => void
    onOpenDocument: (docId: string) => void
    onExport: () => void
    onClose: () => void
}

const LANGUAGES: [string, string][] = [
    ['es', 'Español'], ['en', 'English'], ['pt', 'Português'], ['it', 'Italiano'], ['fr', 'Français'],
    ['de', 'Deutsch'], ['ca', 'Català'], ['gl', 'Galego'], ['eu', 'Euskara'], ['nl', 'Nederlands']
]

const ICONS = { error: AlertCircle, warning: AlertTriangle, info: Info }

export function EpubPublishSheet({
    metadata, build, issues, fallbackLanguage, fallbackTitle, exporting, exportError, savedAs,
    onChange, onOpenDocument, onExport, onClose
}: Props) {
    const { t } = useTranslation()
    const coverInputRef = useRef<HTMLInputElement>(null)
    const detailsRef = useRef<HTMLDivElement>(null)
    const [coverError, setCoverError] = useState(false)
    const [showMore, setShowMore] = useState(false)

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [onClose])

    const filename = useMemo(() => suggestEpubFilename(metadata, fallbackTitle), [metadata, fallbackTitle])
    const blocked = !canExportEpub(issues)
    const pending = issues.filter(i => i.severity !== 'info').length
    const chapters = build ? build.spine.filter(s => s.kind === 'chapter' || s.kind === 'part').length : 0
    const sizeMb = build ? (build.bytes.length / (1024 * 1024)) : 0

    const pickCover = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (!file) return
        setCoverError(false)
        const reader = new FileReader()
        reader.onload = () => {
            const result = typeof reader.result === 'string' ? reader.result : ''
            if (/^data:image\/(png|jpeg)/i.test(result)) onChange({ coverImage: result })
            else setCoverError(true)
        }
        reader.onerror = () => setCoverError(true)
        reader.readAsDataURL(file)
    }

    const fixIssue = (issue: PreflightIssue) => {
        if (issue.fix === 'document' && issue.docIds?.[0]) {
            onOpenDocument(issue.docIds[0])
        } else if (issue.fix === 'cover') {
            coverInputRef.current?.click()
        } else if (issue.fix === 'details') {
            const field = ({
                'title-missing': 'title', 'author-missing': 'author', 'language-missing': 'language',
                'description-missing': 'description', 'isbn-invalid': 'isbn', 'date-invalid': 'date'
            } as Record<string, string>)[issue.code]
            if (['description', 'isbn', 'date'].includes(field)) setShowMore(true)
            // wait for the collapsed section to render
            setTimeout(() => {
                const el = detailsRef.current?.querySelector<HTMLElement>(`[data-field="${field}"]`)
                el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
                el?.focus()
            }, 0)
        }
    }

    const text = (field: keyof ProjectMetadata) => (metadata[field] as string | undefined) || ''
    const input = (field: keyof ProjectMetadata, key: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
        <label className="epv-field">
            <span>{label}</span>
            <input type="text" data-field={key} value={text(field)} onChange={e => onChange({ [field]: e.target.value })} {...props} />
        </label>
    )

    return (
        <div className="epv-sheet" role="dialog" aria-modal="true" aria-label={t('epubPreview.publish.title')}>
            <div className="epv-sheet-header">
                <div>
                    <h3>{t('epubPreview.publish.title')}</h3>
                    {build && (
                        <p className="epv-sheet-sub">
                            {t('epubPreview.publish.summary', { chapters, size: sizeMb < 0.1 ? '< 0.1' : sizeMb.toFixed(1) })}
                        </p>
                    )}
                </div>
                <button className="epv-icon-btn" onClick={onClose} title={t('common.close')} aria-label={t('common.close')}>
                    <X size={18} />
                </button>
            </div>

            <div className="epv-sheet-body">
                {/* Checklist */}
                <section className="epv-section">
                    {!build && !blocked ? (
                        <p className="epv-check-ok"><Loader2 size={16} className="epv-spin" /> {t('epubPreview.publish.checking')}</p>
                    ) : issues.length === 0 ? (
                        <p className="epv-check-ok"><CheckCircle2 size={16} /> {t('epubPreview.publish.ready')}</p>
                    ) : (
                        <ul className="epv-checklist">
                            {issues.map(issue => {
                                const Icon = ICONS[issue.severity]
                                return (
                                    <li key={issue.code} className={`epv-check epv-check-${issue.severity}`}>
                                        <Icon size={16} />
                                        <span className="epv-check-text">
                                            {t(`epubPreview.check.${issue.code}`, {
                                                count: issue.count ?? 0,
                                                detail: issue.code === 'language-missing' ? fallbackLanguage : (issue.detail ?? '')
                                            })}
                                        </span>
                                        {issue.fix && (issue.fix !== 'document' || issue.docIds?.[0]) && (
                                            <button className="epv-link-btn" onClick={() => fixIssue(issue)}>
                                                {t(`epubPreview.publish.fix.${issue.fix}`)}
                                            </button>
                                        )}
                                    </li>
                                )
                            })}
                        </ul>
                    )}
                </section>

                {/* Book details */}
                <section className="epv-section" ref={detailsRef}>
                    <h4>{t('epubPreview.publish.details')}</h4>
                    <div className="epv-details">
                        <div className="epv-cover-field">
                            <button
                                type="button"
                                className={`epv-cover-thumb ${metadata.coverImage ? 'has-image' : ''}`}
                                onClick={() => coverInputRef.current?.click()}
                                title={t(metadata.coverImage ? 'epubPreview.publish.changeCover' : 'epubPreview.publish.chooseCover')}
                            >
                                {metadata.coverImage
                                    ? <img src={metadata.coverImage} alt={t('epubPreview.publish.cover')} />
                                    : <span>{t('epubPreview.publish.chooseCover')}</span>}
                            </button>
                            {metadata.coverImage && (
                                <button type="button" className="epv-link-btn" onClick={() => onChange({ coverImage: '' })}>
                                    {t('epubPreview.publish.removeCover')}
                                </button>
                            )}
                            <input ref={coverInputRef} type="file" accept="image/png,image/jpeg" hidden onChange={pickCover} />
                        </div>
                        <div className="epv-fields">
                            {input('title', 'title', t('epubPreview.publish.fieldTitle'), { placeholder: fallbackTitle })}
                            {input('author', 'author', t('epubPreview.publish.fieldAuthor'))}
                            <label className="epv-field">
                                <span>{t('epubPreview.publish.fieldLanguage')}</span>
                                <select data-field="language" value={metadata.language || ''} onChange={e => onChange({ language: e.target.value })}>
                                    <option value="">{t('epubPreview.publish.languageUnset', { language: fallbackLanguage })}</option>
                                    {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
                                    {metadata.language && !LANGUAGES.some(([code]) => code === metadata.language) && (
                                        <option value={metadata.language}>{metadata.language}</option>
                                    )}
                                </select>
                            </label>
                        </div>
                    </div>
                    <p className={`epv-hint ${coverError ? 'is-error' : ''}`}>
                        {t(coverError ? 'epubPreview.publish.coverError' : 'epubPreview.publish.coverHint')}
                    </p>

                    <button type="button" className={`epv-disclosure ${showMore ? 'is-open' : ''}`} onClick={() => setShowMore(v => !v)} aria-expanded={showMore}>
                        <ChevronDown size={14} /> {t('epubPreview.publish.moreDetails')}
                    </button>
                    {showMore && (
                        <div className="epv-fields epv-fields-more">
                            {input('subtitle', 'subtitle', t('epubPreview.publish.fieldSubtitle'))}
                            <label className="epv-field">
                                <span>{t('epubPreview.publish.fieldDescription')}</span>
                                <textarea data-field="description" rows={3} value={text('description')} onChange={e => onChange({ description: e.target.value })} />
                            </label>
                            {input('publisher', 'publisher', t('epubPreview.publish.fieldPublisher'))}
                            <div className="epv-field-row">
                                {input('isbn', 'isbn', 'ISBN', { placeholder: '978-…', inputMode: 'numeric' })}
                                {input('publicationDate', 'date', t('epubPreview.publish.fieldDate'), { type: 'date' })}
                            </div>
                            <label className="epv-field">
                                <span>{t('epubPreview.publish.fieldDedication')}</span>
                                <textarea data-field="dedication" rows={2} value={text('dedication')} onChange={e => onChange({ dedication: e.target.value })} />
                            </label>
                            <label className="epv-field">
                                <span>{t('epubPreview.publish.fieldCopyright')}</span>
                                <textarea data-field="copyright" rows={2} value={text('copyright')} placeholder={t('epubPreview.publish.copyrightPlaceholder')} onChange={e => onChange({ copyright: e.target.value })} />
                            </label>
                        </div>
                    )}
                </section>
            </div>

            <div className="epv-sheet-footer">
                {exportError && <p className="epv-export-msg is-error" role="alert"><AlertCircle size={14} /> {exportError}</p>}
                {!exportError && savedAs && <p className="epv-export-msg is-ok"><CheckCircle2 size={14} /> {t('epubPreview.publish.saved', { filename: savedAs })}</p>}
                {!exportError && !savedAs && (
                    <p className="epv-export-msg" title={filename}>
                        {blocked ? t('epubPreview.publish.blocked') : filename}
                    </p>
                )}
                <button className="epv-primary-btn" onClick={onExport} disabled={blocked || exporting}>
                    {exporting && <Loader2 size={14} className="epv-spin" />}
                    {exporting
                        ? t('epubPreview.publish.exporting')
                        : pending > 0 && !blocked ? t('epubPreview.publish.exportAnyway') : t('epubPreview.publish.export')}
                </button>
            </div>
        </div>
    )
}
