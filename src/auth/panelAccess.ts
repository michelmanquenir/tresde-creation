import { useEffect, useState } from 'react'

// Acceso al panel: la tienda pública no muestra enlaces al panel y el login vive en una dirección
// propia (VITE_PANEL_LOGIN_PATH). Quien entra a /admin sin sesión ve "Página no encontrada".
// Ojo: esto solo evita llamar la atención. La protección real está en el backend (token + roles
// y bloqueo tras varios intentos fallidos de login).

const raw = (import.meta.env.VITE_PANEL_LOGIN_PATH ?? '').trim()

/** Dirección del login del panel. Se puede cambiar en Vercel con VITE_PANEL_LOGIN_PATH (sin redeploy no cambia). */
export const PANEL_LOGIN_PATH = raw ? `/${raw.replace(/^\/+|\/+$/g, '')}` : '/mk-acceso-5e368e9c'

const DEVICE_KEY = 'tresd-panel-device'

/** Recuerda que en este navegador ya entró alguien del equipo (para mandarlo al login si su sesión vence). */
export function markPanelDevice() {
  try {
    localStorage.setItem(DEVICE_KEY, '1')
  } catch {
    /* sin almacenamiento */
  }
}

export function isPanelDevice() {
  try {
    return localStorage.getItem(DEVICE_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Convierte el panel en una app instalable (PWA): Safari > Compartir > "Agregar a inicio" en el iPhone.
 * Solo el login y el panel enlazan el manifest (/app.webmanifest, generado en vite.config.ts),
 * así la tienda pública no se instala como app del panel. La app abre en el login, que salta al
 * panel si la sesión sigue activa.
 */
export function usePanelApp() {
  useEffect(() => {
    const tags: HTMLElement[] = []
    const link = document.createElement('link')
    link.rel = 'manifest'
    link.href = '/app.webmanifest'
    tags.push(link)
    const metas: Record<string, string> = {
      'apple-mobile-web-app-capable': 'yes',
      'mobile-web-app-capable': 'yes',
      'apple-mobile-web-app-title': 'Mankers3DN',
      'apple-mobile-web-app-status-bar-style': 'default',
    }
    for (const [name, content] of Object.entries(metas)) {
      const meta = document.createElement('meta')
      meta.name = name
      meta.content = content
      tags.push(meta)
    }
    tags.forEach((t) => document.head.appendChild(t))
    return () => tags.forEach((t) => t.remove())
  }, [])
}

/** true si el panel está abierto como app instalada (desde el ícono de inicio), no en el navegador. */
export function isInstalledApp() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

/** Sigue si hay conexión a internet (para avisar en el panel). */
export function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return online
}

/** Pide a los buscadores no indexar la página actual (login y panel). */
export function useNoIndex() {
  useEffect(() => {
    const meta = document.createElement('meta')
    meta.name = 'robots'
    meta.content = 'noindex, nofollow'
    document.head.appendChild(meta)
    return () => meta.remove()
  }, [])
}
