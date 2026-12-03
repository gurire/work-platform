/// <reference types="vite/client" />
import '@fontsource-variable/inter'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { loadAuthConfig } from './auth/auth'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

/**
 * The sign-in settings come from the API, so they are read before any screen loads: the
 * screens decide between Cognito and development sign-in as soon as they are imported.
 */
async function start(mount: HTMLElement): Promise<void> {
  try {
    await loadAuthConfig()
  } catch {
    // A deployed site must never fall back to development sign-in.
    if (import.meta.env.PROD) {
      mount.textContent =
        'The Work Platform cannot reach its server right now. Please try again in a minute.'
      return
    }
  }
  const { App } = await import('./App')
  createRoot(mount).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void start(root)
