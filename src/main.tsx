import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { isInstalledApp, isPanelDevice } from './auth/panelAccess'

// La app del panel instalada en el celular abre directo en el panel (no en la portada de la tienda)
if (isInstalledApp() && isPanelDevice() && window.location.pathname === '/') {
  window.history.replaceState(null, '', '/admin')
}

// Tras publicar una versión nueva, una pestaña (o la app del panel) abierta desde antes puede pedir
// archivos que ya no existen al cambiar de sección. En ese caso se recarga una vez para tomar la versión nueva.
window.addEventListener('vite:preloadError', (event) => {
  const KEY = 'tresd-reloaded-at'
  const last = Number(sessionStorage.getItem(KEY) ?? 0)
  if (Date.now() - last < 10_000) return // ya se intentó recién: no entrar en un bucle
  sessionStorage.setItem(KEY, String(Date.now()))
  event.preventDefault()
  window.location.reload()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
