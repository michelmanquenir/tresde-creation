import { useEffect, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import BrandLogo from '../components/BrandLogo'
import { useAuth } from '../context/AuthContext'
import { DELIVERIES_CHANGED_EVENT, deliveriesApi } from '../api/deliveries'
import { ROLE_LABEL, isSeller } from '../auth/authService'
import { PANEL_LOGIN_PATH, isInstalledApp, useNoIndex, useOnline, usePanelApp } from '../auth/panelAccess'
import Icon from '../components/Icon'
import ThemePicker from '../components/ThemePicker'
import './admin.css'

// Menú del panel. "Productos" queda activo también al editar un producto.
// adminOnly: solo lo ve el administrador (los trabajadores no).
// seller: lo ve también el vendedor (que solo ve estas opciones).
const SELLER_HOME = '/admin/ventas/nueva'
const SELLER_PATHS = ['/admin/ventas/nueva', '/admin/ventas', '/admin/productos']
const MENU = [
  { to: '/admin', label: 'Inicio', icon: 'home', isActive: (p: string) => p === '/admin' },
  {
    to: '/admin/productos',
    label: 'Productos',
    icon: 'layers',
    isActive: (p: string) => p.startsWith('/admin/productos') && p !== '/admin/productos/nuevo',
    seller: true,
  },
  { to: '/admin/productos/nuevo', label: 'Nuevo producto', icon: 'plus', isActive: (p: string) => p === '/admin/productos/nuevo' },
  { to: '/admin/ventas/nueva', label: 'Nueva venta', icon: 'cart', isActive: (p: string) => p === '/admin/ventas/nueva', seller: true },
  { to: '/admin/ventas', label: 'Ventas', icon: 'chart', isActive: (p: string) => p === '/admin/ventas', seller: true },
  { to: '/admin/ventas/detalle', label: 'Detalle de ventas', icon: 'receipt', isActive: (p: string) => p === '/admin/ventas/detalle' },
  { to: '/admin/inventario', label: 'Inventario', icon: 'box', isActive: (p: string) => p === '/admin/inventario' },
  { to: '/admin/entregas', label: 'Entregas', icon: 'truck', isActive: (p: string) => p === '/admin/entregas' },
  { to: '/admin/cuadratura', label: 'Cuadratura', icon: 'wallet', isActive: (p: string) => p === '/admin/cuadratura', adminOnly: true },
  { to: '/admin/categorias', label: 'Categorías', icon: 'layers', isActive: (p: string) => p === '/admin/categorias' },
  { to: '/admin/filamentos', label: 'Filamentos', icon: 'palette', isActive: (p: string) => p === '/admin/filamentos' },
  { to: '/admin/accesorios', label: 'Accesorios', icon: 'key', isActive: (p: string) => p === '/admin/accesorios' },
  { to: '/admin/llaveros', label: 'Llaveros 3D', icon: 'key', isActive: (p: string) => p === '/admin/llaveros' },
  { to: '/admin/qr', label: 'Códigos QR', icon: 'qr', isActive: (p: string) => p === '/admin/qr', adminOnly: true },
  { to: '/admin/usuarios', label: 'Usuarios', icon: 'user', isActive: (p: string) => p === '/admin/usuarios', adminOnly: true },
  { to: '/admin/configuracion', label: 'Configuración', icon: 'gear', isActive: (p: string) => p === '/admin/configuracion', adminOnly: true },
]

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
          <p className="admin-menu-label">Gestión</p>
          {MENU.filter((item) =>
            seller ? 'seller' in item : !('adminOnly' in item) || session?.role === 'ADMIN',
          ).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end
              className={() => `admin-menu-link ${item.isActive(pathname) ? 'active' : ''}`}
            >
              <Icon name={item.icon} size={19} /> {item.label}
              {item.to === '/admin/entregas' && pendingDeliveries > 0 && (
                <span className="menu-badge" aria-label={`${pendingDeliveries} por recibir`}>{pendingDeliveries}</span>
              )}
            </NavLink>
          ))}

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
