import { useEffect } from 'react'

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
