import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './index.css'
import './motion.css'
import { initSkin } from './skin'
import { init, installGlobalListeners } from './store'
import { initSubjectPalette } from './subjectPalette'

initSkin()
initSubjectPalette()
installGlobalListeners()
void init().then(async () => {
  if (import.meta.env.DEV && import.meta.env.MODE !== 'test') {
    const { maybeAutoSeedDev } = await import('./devSeed')
    await maybeAutoSeedDev()
  }
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
