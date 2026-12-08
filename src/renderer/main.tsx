import { createRoot } from 'react-dom/client'
import type { DesktopApi } from '../shared/contracts'
import { App } from './App'
import './workspace.css'
import './documents.css'

declare global {
  interface Window { desktop: DesktopApi }
}

createRoot(document.getElementById('root')!).render(<App />)
