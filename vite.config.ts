import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

// Mismo valor por defecto que PANEL_LOGIN_PATH en src/auth/panelAccess.ts (si cambias uno, cambia el otro)
const DEFAULT_PANEL_LOGIN_PATH = '/mk-acceso-5e368e9c'

/**
 * Manifest de la app del panel (/app.webmanifest). Permite instalar el panel en el iPhone con
 * Safari > Compartir > "Agregar a inicio". Abre en el login del panel, que salta directo a /admin
 * si la sesión sigue activa. Solo las páginas del panel lo enlazan (ver usePanelApp), así la tienda
 * pública no se instala como "app del panel".
 */
function panelManifest(loginPath: string): Plugin {
  const manifest = JSON.stringify(
    {
      name: 'Mankers3DN Panel',
      short_name: 'Mankers3DN',
      description: 'Panel de administración de Mankers3DN',
      lang: 'es',
      id: '/admin',
      start_url: loginPath,
      scope: '/',
      display: 'standalone',
      orientation: 'portrait',
      background_color: '#14131f',
      theme_color: '#1d1b2e',
      icons: [
        { src: '/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
        { src: '/brand/app-icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/brand/app-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/brand/app-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    null,
    2,
  )
  return {
    name: 'panel-manifest',
    configureServer(server) {
      server.middlewares.use('/app.webmanifest', (_req, res) => {
        res.setHeader('Content-Type', 'application/manifest+json')
        res.end(manifest)
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'app.webmanifest', source: manifest })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const raw = (loadEnv(mode, process.cwd(), 'VITE_').VITE_PANEL_LOGIN_PATH ?? '').trim()
  const loginPath = raw ? `/${raw.replace(/^\/+|\/+$/g, '')}` : DEFAULT_PANEL_LOGIN_PATH

  return {
    plugins: [react(), panelManifest(loginPath)],
    server: {
      // En desarrollo, las llamadas a /api van al backend Spring Boot local.
      // Para el navegador es el mismo origen, así que se quita el header Origin
      // y el backend no aplica CORS (funciona en cualquier puerto de Vite).
      proxy: {
        '/api': {
          target: 'http://localhost:8080',
          configure: (proxy) => {
            proxy.on('proxyReq', (proxyReq) => proxyReq.removeHeader('origin'))
          },
        },
      },
    },
  }
})
