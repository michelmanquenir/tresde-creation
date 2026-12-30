import { useEffect, useState } from 'react'
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import BrandLogo from '../components/BrandLogo'
import { useAuth } from '../context/AuthContext'
import { DELIVERIES_CHANGED_EVENT, deliveriesApi } from '../api/deliveries'
import { ROLE_LABEL, isSeller } from '../auth/authService'
import { PANEL_LOGIN_PATH, isInstalledApp, useNoIndex, useOnline, usePanelApp } from '../auth/panelAccess'
import Icon from '../components/Icon'
import AdminMenu from './AdminMenu'
import ThemePicker from '../components/ThemePicker'
import './admin.css'

// El menú y sus grupos están en AdminMenu.tsx
const SELLER_HOME = '/admin/ventas/nueva'
const SELLER_PATHS = ['/admin/ventas/nueva', '/admin/ventas', '/admin/productos']

export default function AdminLayout() {
  const { session, logout } = useAuth()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  // Entregas que esperan que yo las acepte (aviso en el menú)
  const [pendingDeliveries, setPendingDeliveries] = useState(0)
  const seller = isSeller(session?.role)
  useNoIndex()
  usePanelApp()
  const online = useOnline()
  const installed = isInstalledApp()

  useEffect(() => {
    if (seller) return // el vendedor no usa entregas
    let cancelled = false
    const load = () =>
      deliveriesApi
        .pendingCount()
        .then((r) => !cancelled && setPendingDeliveries(r.count))
        .catch(() => {})
    load()
    window.addEventListener(DELIVERIES_CHANGED_EVENT, load)
    return () => {
      cancelled = true
      window.removeEventListener(DELIVERIES_CHANGED_EVENT, load)
    }
  }, [pathname, seller])

  const onLogout = () => {
    logout()
    navigate(PANEL_LOGIN_PATH, { replace: true })
  }

  // El vendedor solo puede estar en Ventas y Productos (lista): cualquier otra sección lo devuelve a Ventas
  if (seller && !SELLER_PATHS.includes(pathname)) return <Navigate to={SELLER_HOME} replace />

  const logo = (
    <Link to={seller ? SELLER_HOME : '/admin'} className="logo">
      <BrandLogo size="sm" /> <span className="admin-pill">Panel</span>
    </Link>
  )

  return (
    <div className="admin admin-shell">
      {/* Barra superior (solo móvil) */}
      <header className="admin-topbar">
        <button className="icon-btn" onClick={() => setMenuOpen(true)} aria-label="Abrir menú del panel">
          <Icon name="menu" />
        </button>
        {logo}
        <ThemePicker className="on-dark" />
      </header>

      <div className={`drawer-backdrop admin-backdrop ${menuOpen ? 'show' : ''}`} onClick={() => setMenuOpen(false)} />

      <aside className={`admin-sidebar ${menuOpen ? 'show' : ''}`} aria-label="Menú del panel">
        <div className="admin-sidebar-head">
          {logo}
          <button className="icon-btn admin-sidebar-close" onClick={() => setMenuOpen(false)} aria-label="Cerrar menú">
            <Icon name="close" />
          </button>
        </div>

        {/* En móvil, el menú se cierra al elegir una opción */}
        <nav className="admin-menu" onClick={(e) => (e.target as Element).closest('a') && setMenuOpen(false)}>
          <AdminMenu role={session?.role} pendingDeliveries={pendingDeliveries} />

          <p className="admin-menu-label">Tienda</p>
          <Link to="/" className="admin-menu-link">
            <Icon name="cart" size={19} /> Ver tienda
          </Link>
          {/* En la app instalada no hay botón de recargar del navegador */}
          {installed && (
            <button type="button" className="admin-menu-link" onClick={() => window.location.reload()}>
              <Icon name="refresh" size={19} /> Recargar app
            </button>
          )}
        </nav>

        <div className="admin-sidebar-foot">
          <div className="admin-user" title={session?.username}>
            <span className="admin-avatar" aria-hidden="true">{session?.name.charAt(0)}</span>
            <div>
              <strong>{session?.name}</strong>
              <span>{session ? ROLE_LABEL[session.role] : ''} · {session?.username}</span>
            </div>
            <ThemePicker className="on-dark admin-sidebar-theme" />
          </div>
          <button className="admin-logout" onClick={onLogout}>
            <Icon name="logout" size={17} /> Cerrar sesión
          </button>
        </div>
      </aside>

      <main className="admin-main">
        {!online && (
          <div className="admin-offline" role="status">
            Sin conexión a internet. Los datos pueden no estar al día y no se podrán guardar cambios hasta que vuelva.
          </div>
        )}
        <Outlet />
      </main>
    </div>
  )
}
