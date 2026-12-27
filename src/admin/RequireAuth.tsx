import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { canUsePanel } from '../auth/authService'
import { PANEL_LOGIN_PATH, isInstalledApp, isPanelDevice } from '../auth/panelAccess'

// Al panel entran administradores, trabajadores y vendedores. Sin sesión (o con una cuenta de cliente)
// muestra "no encontrada", salvo en un navegador del equipo, que va al login y recuerda a dónde quería ir.
// adminOnly: secciones solo para el administrador (Usuarios, Configuración); un trabajador vuelve al inicio.
export default function RequireAuth({ children, adminOnly = false }: { children: ReactNode; adminOnly?: boolean }) {
  const { session } = useAuth()
  const location = useLocation()

  if (!canUsePanel(session?.role)) {
    // Un visitante cualquiera ve "Página no encontrada": así /admin no revela dónde está el login.
    // Solo en un navegador donde ya entró alguien del equipo (p. ej. sesión vencida) se manda al login.
    // La app del panel instalada en el celular también va al login: en el iPhone no comparte la sesión con Safari.
    if (!isPanelDevice() && !isInstalledApp()) return <Navigate to="/pagina-no-encontrada" replace />
    return <Navigate to={PANEL_LOGIN_PATH} replace state={{ from: location.pathname + location.search }} />
  }
  if (adminOnly && session?.role !== 'ADMIN') return <Navigate to="/admin" replace />
  return <>{children}</>
}
