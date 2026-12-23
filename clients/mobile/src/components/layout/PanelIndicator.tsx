import type { PanelIndex } from '../../App'

interface PanelIndicatorProps {
    activePanel: PanelIndex
    onPanelChange: (panel: PanelIndex) => void
}

export function PanelIndicator({ activePanel, onPanelChange }: PanelIndicatorProps) {
    return (
        <div className="panel-indicator">
            {([0, 1, 2] as PanelIndex[]).map((index) => (
                <button
                    key={index}
                    className={`panel-dot-wrapper ${activePanel === index ? 'active' : ''}`}
                    onClick={() => onPanelChange(index)}
                    aria-label={`Go to panel ${index + 1}`}
                >
                    <div className="panel-dot" />
                </button>
            ))}
        </div>
    )
}
