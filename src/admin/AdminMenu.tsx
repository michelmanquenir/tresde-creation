import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { isSeller, type Role } from '../auth/authService'
import Icon from '../components/Icon'

// Menú del panel, ordenado en grupos desplegables.
// adminOnly: solo lo ve el administrador (los trabajadores no).
type Item = {
  to: string
  label: string
  adminOnly?: boolean
  isActive?: (path: string) => boolean // por defecto, la dirección exacta
}
type Group = { id: string; label: string; icon: string; items: Item[] }

const GROUPS: Group[] = [
  {
    id: 'ventas',
    label: 'Ventas',
    icon: 'chart',
    items: [
      { to: '/admin/ventas', label: 'Resumen' },
      { to: '/admin/ventas/nueva', label: 'Nueva venta' },
      { to: '/admin/ventas/detalle', label: 'Detalle por producto' },
      { to: '/admin/cuadratura', label: 'Cuadratura', adminOnly: true },
    ],
  },
  {
    id: 'productos',
    label: 'Productos',
    icon: 'layers',
    items: [
      {
        to: '/admin/productos',
        label: 'Lista de productos',
        // También queda marcado al editar un producto
        isActive: (p) => p.startsWith('/admin/productos') && p !== '/admin/productos/nuevo',
      },
      { to: '/admin/productos/nuevo', label: 'Nuevo producto' },
      { to: '/admin/categorias', label: 'Categorías' },
    ],
  },
  {
    id: 'bodega',
    label: 'Bodega',
    icon: 'box',
    items: [
      { to: '/admin/inventario', label: 'Inventario' },
      { to: '/admin/entregas', label: 'Entregas' },
      { to: '/admin/filamentos', label: 'Filamentos' },
      { to: '/admin/accesorios', label: 'Accesorios' },
    ],
  },
  {
    id: 'herramientas',
    label: 'Herramientas',
    icon: 'sparkle',
    items: [
      { to: '/admin/llaveros', label: 'Llaveros 3D' },
      { to: '/admin/qr', label: 'Códigos QR', adminOnly: true },
    ],
  },
  {
    id: 'administracion',
    label: 'Administración',
    icon: 'gear',
    items: [
      { to: '/admin/usuarios', label: 'Usuarios', adminOnly: true },
      { to: '/admin/configuracion', label: 'Configuración', adminOnly: true },
    ],
  },
]

// El vendedor tiene tan pocas opciones que las ve directo, sin grupos
const SELLER_ITEMS = [
  { to: '/admin/ventas/nueva', label: 'Nueva venta', icon: 'cart' },
  { to: '/admin/ventas', label: 'Mis ventas', icon: 'chart' },
  { to: '/admin/productos', label: 'Productos', icon: 'layers' },
]

const itemActive = (item: Item, path: string) => (item.isActive ? item.isActive(path) : item.to === path)

// Grupos abiertos: se recuerdan en este navegador. La primera vez solo parte abierto Ventas.
const OPEN_KEY = 'tresd-menu-abierto'
function readOpen(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null')
    if (Array.isArray(saved)) return saved.filter((x): x is string => typeof x === 'string')
  } catch {
    /* sin almacenamiento o dato dañado */
  }
  return ['ventas']
}

export default function AdminMenu({ role, pendingDeliveries }: { role?: Role; pendingDeliveries: number }) {
  const { pathname } = useLocation()
  const [open, setOpen] = useState(readOpen)
  const activeGroup = GROUPS.find((g) => g.items.some((i) => itemActive(i, pathname)))?.id

  // Al entrar a una sección, su grupo se abre solo (después se puede cerrar a mano)
  useEffect(() => {
    if (activeGroup) setOpen((prev) => (prev.includes(activeGroup) ? prev : [...prev, activeGroup]))
  }, [activeGroup])

  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(open))
    } catch {
      /* sin almacenamiento */
    }
  }, [open])

  const toggle = (id: string) => setOpen((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  if (isSeller(role)) {
    return SELLER_ITEMS.map((i) => (
      <Link key={i.to} to={i.to} className={`admin-menu-link ${i.to === pathname ? 'active' : ''}`} aria-current={i.to === pathname ? 'page' : undefined}>
        <Icon name={i.icon} size={19} /> {i.label}
      </Link>
    ))
  }

  const badge = pendingDeliveries > 0 && (
    <span className="menu-badge" aria-label={`${pendingDeliveries} por recibir`}>{pendingDeliveries}</span>
  )

  return (
    <>
      <Link to="/admin" className={`admin-menu-link ${pathname === '/admin' ? 'active' : ''}`} aria-current={pathname === '/admin' ? 'page' : undefined}>
        <Icon name="home" size={19} /> Inicio
      </Link>

      {GROUPS.map((g) => {
        const items = g.items.filter((i) => !i.adminOnly || role === 'ADMIN')
        if (items.length === 0) return null
        const isOpen = open.includes(g.id)
        return (
          <div key={g.id} className={`menu-group ${isOpen ? 'is-open' : ''} ${g.id === activeGroup ? 'has-active' : ''}`}>
            <button type="button" className="admin-menu-link menu-group-head" onClick={() => toggle(g.id)} aria-expanded={isOpen} aria-controls={`menu-${g.id}`}>
              <Icon name={g.icon} size={19} /> {g.label}
              {/* Con el grupo cerrado, el aviso de entregas se ve aquí */}
              {!isOpen && g.id === 'bodega' && badge}
              <span className="menu-chevron"><Icon name="chevron" size={16} /></span>
            </button>
            <ul id={`menu-${g.id}`} className="menu-sub" hidden={!isOpen}>
              {items.map((i) => {
                const active = itemActive(i, pathname)
                return (
                  <li key={i.to}>
                    <Link to={i.to} className={`admin-menu-link ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
                      {i.label}
                      {i.to === '/admin/entregas' && badge}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </>
  )
}
