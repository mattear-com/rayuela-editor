import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import './components/layout/context-tabs.css'
import './components/views/mobile-views.css'
import './components/panels/binder-mobile.css'
import './pro-shell.css' // last: the calm layer over the app chrome
import './i18n/i18n' // Import i18n config
import { useCommentsStore } from './stores/comments'

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <App />
    </StrictMode>,
)

// Cleanup any duplicate comments from the append-on-import bug
// Run after store hydrates from IndexedDB
setTimeout(() => {
    useCommentsStore.getState().cleanupDuplicates()
}, 3000)
