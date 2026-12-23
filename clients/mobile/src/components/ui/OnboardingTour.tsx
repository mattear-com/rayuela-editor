/**
 * OnboardingTour - Step-by-step guided tour for first-time users.
 * Highlights each section of the editor with a spotlight effect and tooltip.
 */
import { useState, useEffect, useCallback, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { PanelIndex } from '../../App'
import './OnboardingTour.css'

interface TourStep {
    selector: string
    titleKey: string
    descKey: string
    defaultTitle: string
    defaultDesc: string
    mobilePanel?: PanelIndex  // which panel to show on mobile
    optional?: boolean        // skip if element not found
}

const TOUR_STEPS: TourStep[] = [
    {
        selector: '.top-bar',
        titleKey: 'tour.topBarTitle',
        descKey: 'tour.topBarDesc',
        defaultTitle: 'Top Bar',
        defaultDesc: 'Access your project menu and settings from here.',
    },
    {
        selector: '.panel.panel-left',
        titleKey: 'tour.binderTitle',
        descKey: 'tour.binderDesc',
        defaultTitle: 'The Binder',
        defaultDesc: 'Your project\'s file tree. Create folders and documents to organize your manuscript structure.',
        mobilePanel: 0,
    },
    {
        selector: '.panel.panel-center',
        titleKey: 'tour.editorTitle',
        descKey: 'tour.editorDesc',
        defaultTitle: 'The Editor',
        defaultDesc: 'Your main writing space. Select a document from the Binder and start writing.',
        mobilePanel: 1,
    },
    {
        selector: '.mobile-editor-toolbar',
        titleKey: 'tour.toolbarTitle',
        descKey: 'tour.toolbarDesc',
        defaultTitle: 'Formatting Toolbar',
        defaultDesc: 'Format your text with bold, italic, headings, lists, and more. Scroll for additional options.',
        mobilePanel: 1,
        optional: true,
    },
    {
        selector: '.panel.panel-right',
        titleKey: 'tour.contextTitle',
        descKey: 'tour.contextDesc',
        defaultTitle: 'Context Panel',
        defaultDesc: 'Notes, characters, bookmarks, comments, version history, and AI writing assistant live here.',
        mobilePanel: 2,
    },
    {
        selector: '.floating-toolbar',
        titleKey: 'tour.floatingTitle',
        descKey: 'tour.floatingDesc',
        defaultTitle: 'Floating Toolbar',
        defaultDesc: 'Quick access to search, view mode, theme toggle, and navigation. You can drag it anywhere.',
        optional: true,
    },
]

interface OnboardingTourProps {
    onComplete: () => void
    onPanelChange: (panel: PanelIndex) => void
    isDesktop: boolean
}

interface SpotlightRect {
    top: number
    left: number
    width: number
    height: number
}

export function OnboardingTour({ onComplete, onPanelChange, isDesktop }: OnboardingTourProps) {
    const { t } = useTranslation()
    const [currentStep, setCurrentStep] = useState(0)
    const [spotlight, setSpotlight] = useState<SpotlightRect | null>(null)
    const [tooltipStyle, setTooltipStyle] = useState<React.CSSProperties>({})
    const [isTransitioning, setIsTransitioning] = useState(false)
    const stepsRef = useRef(TOUR_STEPS)
    // Latest onComplete without making goToStep depend on its (unstable) identity
    const onCompleteRef = useRef(onComplete)
    onCompleteRef.current = onComplete

    // Filter steps that exist in DOM (skip optional ones that aren't found)
    const getValidSteps = useCallback(() => {
        return stepsRef.current.filter(step => {
            if (!step.optional) return true
            const el = document.querySelector(step.selector)
            return el && el.getBoundingClientRect().width > 0
        })
    }, [])

    const [validSteps, setValidSteps] = useState<TourStep[]>([])

    // Initialize valid steps
    useEffect(() => {
        // Small delay to let DOM settle
        const timer = setTimeout(() => {
            setValidSteps(getValidSteps())
        }, 100)
        return () => clearTimeout(timer)
    }, [getValidSteps])

    // Measure target element and position tooltip
    const measureAndPosition = useCallback((step: TourStep): boolean => {
        const el = document.querySelector(step.selector)
        if (!el) {
            setSpotlight(null)
            return false
        }

        const rect = el.getBoundingClientRect()
        const padding = 6

        const spotRect: SpotlightRect = {
            top: rect.top - padding,
            left: rect.left - padding,
            width: rect.width + padding * 2,
            height: rect.height + padding * 2,
        }
        setSpotlight(spotRect)

        // Position tooltip above or below the spotlight
        const tooltipWidth = Math.min(320, window.innerWidth - 32)
        const spaceBelow = window.innerHeight - (spotRect.top + spotRect.height)
        const spaceAbove = spotRect.top
        const tooltipHeight = 180 // approximate

        let top: number
        if (spaceBelow > tooltipHeight + 16) {
            // Below the spotlight
            top = spotRect.top + spotRect.height + 12
        } else if (spaceAbove > tooltipHeight + 16) {
            // Above the spotlight
            top = spotRect.top - tooltipHeight - 12
        } else {
            // Center vertically if no room
            top = Math.max(16, (window.innerHeight - tooltipHeight) / 2)
        }

        // Horizontal: center relative to spotlight, clamped to viewport
        let left = spotRect.left + (spotRect.width - tooltipWidth) / 2
        left = Math.max(16, Math.min(left, window.innerWidth - tooltipWidth - 16))

        setTooltipStyle({
            top: `${top}px`,
            left: `${left}px`,
            width: `${tooltipWidth}px`,
        })
        return true
    }, [])

    // Navigate to step
    const goToStep = useCallback((stepIndex: number) => {
        if (validSteps.length === 0) return

        const step = validSteps[stepIndex]
        if (!step) return

        // Target not in the DOM (e.g. panel hidden): skip the step instead of
        // rendering nothing forever with the tour still "running"
        const place = () => {
            if (measureAndPosition(step)) return
            if (stepIndex < validSteps.length - 1) {
                setCurrentStep(stepIndex + 1)
            } else {
                onCompleteRef.current()
            }
        }

        // On mobile, switch panel first then measure after transition
        if (!isDesktop && step.mobilePanel !== undefined) {
            setIsTransitioning(true)
            onPanelChange(step.mobilePanel)
            return setTimeout(() => {
                place()
                setIsTransitioning(false)
            }, 400) // wait for panel slide transition
        } else {
            place()
        }
    }, [validSteps, isDesktop, onPanelChange, measureAndPosition])

    // Position on step change
    useEffect(() => {
        if (validSteps.length > 0) {
            const timer = goToStep(currentStep)
            if (timer) return () => clearTimeout(timer)
        }
    }, [currentStep, validSteps, goToStep])

    // Recalculate on resize
    useEffect(() => {
        const handleResize = () => {
            if (validSteps.length > 0 && validSteps[currentStep]) {
                measureAndPosition(validSteps[currentStep])
            }
        }
        window.addEventListener('resize', handleResize)
        return () => window.removeEventListener('resize', handleResize)
    }, [currentStep, validSteps, measureAndPosition])

    const handleNext = useCallback(() => {
        if (currentStep < validSteps.length - 1) {
            setCurrentStep(prev => prev + 1)
        } else {
            onComplete()
        }
    }, [currentStep, validSteps.length, onComplete])

    const handleSkip = useCallback(() => {
        onComplete()
    }, [onComplete])

    // Don't render until steps are validated
    if (validSteps.length === 0 || !spotlight) return null

    const step = validSteps[currentStep]
    if (!step) return null

    const isLastStep = currentStep === validSteps.length - 1

    return createPortal(
        <>
            {/* Clickable backdrop to prevent interaction */}
            <div className="tour-backdrop" onClick={(e) => e.stopPropagation()} />

            {/* Spotlight cutout */}
            {!isTransitioning && (
                <div
                    className="tour-spotlight"
                    style={{
                        top: spotlight.top,
                        left: spotlight.left,
                        width: spotlight.width,
                        height: spotlight.height,
                    }}
                />
            )}

            {/* Tooltip */}
            {!isTransitioning && (
                <div className="tour-tooltip" style={tooltipStyle}>
                    <div className="tour-tooltip-step">
                        {t('tour.stepOf', {
                            current: currentStep + 1,
                            total: validSteps.length,
                            defaultValue: `${currentStep + 1} of ${validSteps.length}`,
                        })}
                    </div>
                    <h3 className="tour-tooltip-title">
                        {t(step.titleKey, step.defaultTitle)}
                    </h3>
                    <p className="tour-tooltip-desc">
                        {t(step.descKey, step.defaultDesc)}
                    </p>
                    <div className="tour-tooltip-footer">
                        <button className="tour-skip-btn" onClick={handleSkip}>
                            {t('tour.skip', 'Skip Tour')}
                        </button>
                        <button className="tour-next-btn" onClick={handleNext}>
                            {isLastStep
                                ? t('tour.done', 'Done')
                                : t('tour.next', 'Next')
                            }
                        </button>
                    </div>
                </div>
            )}
        </>,
        document.body
    )
}
