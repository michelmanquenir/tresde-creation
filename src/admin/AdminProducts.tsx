import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { LOW_STOCK, formatPrice, productCategories, type Product } from '../data/catalog'
import { useCategories } from '../context/CategoriesContext'
import { useProducts } from '../context/ProductsContext'
import { adminApi } from '../api/products'
import Icon from '../components/Icon'
import ProductImage from '../components/ProductImage'
import { useCostSettings } from '../api/settings'
import { computeCost, formatCost, saleSummary, type CostSettings } from '../utils/pricing'

// Ganancia por pieza bajo el precio (en rojo si se pierde dinero, en ámbar si está bajo el sugerido)
function ProfitHint({ product: p, settings }: { product: Product; settings: CostSettings | null }) {
  if (!settings) return null
  const cost = computeCost(p.cost, p.material, settings)
  if (!cost) return <span className="profit-hint muted">Sin costos</span>
  const { profit } = saleSummary(p.price, cost.total, settings)
  const tone = profit < 0 ? 'is-loss' : p.price < cost.suggested ? 'is-low' : 'is-ok'
  const title = `Costo ${formatCost(cost.total)} · sugerido ${formatPrice(cost.suggested)}`
  return (
    <span className={`profit-hint ${tone}`} title={title}>
      Ganancia {formatCost(profit)}
    </span>
  )
}

// Orden de la tabla: al tocar una columna se ordena; al tocarla de nuevo se invierte.
type SortKey = 'name' | 'category' | 'price' | 'stock' | 'status'
type Sort = { key: SortKey; dir: 'asc' | 'desc' } | null
// Números parten de mayor a menor; textos, de la A a la Z
const FIRST_DIR: Record<SortKey, 'asc' | 'desc'> = { name: 'asc', category: 'asc', price: 'desc', stock: 'desc', status: 'asc' }
const SORT_OPTIONS: { value: string; label: string }[] = [
  { value: '', label: 'Orden original' },
  { value: 'stock:desc', label: 'Stock: mayor a menor' },
  { value: 'stock:asc', label: 'Stock: menor a mayor' },
  { value: 'price:desc', label: 'Precio: mayor a menor' },
  { value: 'price:asc', label: 'Precio: menor a mayor' },
  { value: 'name:asc', label: 'Nombre: A → Z' },
  { value: 'name:desc', label: 'Nombre: Z → A' },
  { value: 'category:asc', label: 'Categoría: A → Z' },
  { value: 'status:asc', label: 'Visibles primero' },
  { value: 'status:desc', label: 'Ocultos primero' },
]

// La casilla "No mostrar ocultos" se recuerda en este navegador
const HIDE_KEY = 'tresd-productos-sin-ocultos'
const readHideHidden = () => {
  try {
    return localStorage.getItem(HIDE_KEY) === '1'
  } catch {
    return false
  }
}

export default function AdminProducts() {
  const { reload: reloadStore } = useProducts()
  const { categories, getCategory } = useCategories()
  const [products, setProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [query, setQuery] = useState('')
  const location = useLocation()
  const [category, setCategory] = useState(() => new URLSearchParams(location.search).get('categoria') ?? '')
  const [error, setError] = useState('')
  const { saved, createdId } = (location.state as { saved?: string; createdId?: string } | null) ?? {}
  const [notice, setNotice] = useState(saved ? 'saved' : '')
  const fileInput = useRef<HTMLInputElement>(null)
  const costSettings = useCostSettings()
  const [sort, setSort] = useState<Sort>(null)
  const [hideHidden, setHideHidden] = useState(readHideHidden)

  const onHideHidden = (value: boolean) => {
    setHideHidden(value)
    try {
      localStorage.setItem(HIDE_KEY, value ? '1' : '0')
    } catch {
      /* sin almacenamiento: solo dura esta visita */
    }
  }

  const load = () =>
    adminApi
      .list()
      .then((list) => {
        setProducts(list)
        setError('')
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'No se pudieron cargar los productos.'))
      .finally(() => setLoading(false))

  useEffect(() => {
    load()
  }, [])

  // Lo que coincide con la búsqueda y la categoría, y cuántos de esos están ocultos
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    return products.filter(
      (p) => (!category || productCategories(p).includes(category)) && (!q || p.name.toLowerCase().includes(q)),
    )
  }, [products, query, category])
  const hiddenMatches = matches.filter((p) => p.hidden).length

  const list = useMemo(() => {
    const filtered = hideHidden ? matches.filter((p) => !p.hidden) : matches
    if (!sort) return filtered
    const catName = (p: Product) => getCategory(p.category)?.name ?? ''
    const cmp: Record<SortKey, (a: Product, b: Product) => number> = {
      name: (a, b) => a.name.localeCompare(b.name, 'es'),
      category: (a, b) => catName(a).localeCompare(catName(b), 'es'),
      price: (a, b) => a.price - b.price,
      stock: (a, b) => (a.stock ?? 0) - (b.stock ?? 0),
      status: (a, b) => Number(!!a.hidden) - Number(!!b.hidden),
    }
    const sign = sort.dir === 'asc' ? 1 : -1
    // Empates: por nombre, para que el orden no salte
    return [...filtered].sort((a, b) => sign * cmp[sort.key](a, b) || a.name.localeCompare(b.name, 'es'))
  }, [matches, hideHidden, sort, getCategory])

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: FIRST_DIR[key] }))
  const sortHeader = (key: SortKey, label: string) => {
    const active = sort?.key === key
    const hint = (dir: 'asc' | 'desc') =>
      key === 'name' || key === 'category' ? (dir === 'asc' ? 'A → Z' : 'Z → A')
        : key === 'status' ? (dir === 'asc' ? 'visibles primero' : 'ocultos primero')
        : dir === 'desc' ? 'mayor a menor' : 'menor a mayor'
    const next = active ? (sort.dir === 'asc' ? 'desc' : 'asc') : FIRST_DIR[key]
    return (
      <span role="columnheader" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className={`sort-th ${active ? 'is-active' : ''}`} onClick={() => toggleSort(key)} title={`Ordenar: ${hint(next)}`}>
          {label}
          <span className={`sort-arrow ${active ? sort.dir : ''}`} aria-hidden="true">{active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
        </button>
      </span>
    )
  }

  // Ejecuta una acción contra la API y muestra el error si falla
  const run = async (id: string, action: () => Promise<unknown>) => {
    setError('')
    setNotice('')
    setBusyId(id)
    try {
      await action()
      reloadStore()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo completar la acción.')
    } finally {
      setBusyId('')
    }
  }

  const onToggleHidden = (p: Product) =>
    run(p.id, async () => {
      const updated = await adminApi.setHidden(p.id, !p.hidden)
      setProducts((prev) => prev.map((x) => (x.id === p.id ? updated : x)))
    })

  const onDelete = (p: Product) => {
    if (!confirm(`¿Eliminar "${p.name}"? Esta acción no se puede deshacer.`)) return
    run(p.id, async () => {
      await adminApi.remove(p.id)
      setProducts((prev) => prev.filter((x) => x.id !== p.id))
    })
  }

  const onExport = () => {
    const exportable = products.map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest)
    const blob = new Blob([JSON.stringify(exportable, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `productos-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const onImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const data = JSON.parse(await file.text())
      if (!Array.isArray(data) || !data.every((p) => p && typeof p.id === 'string' && typeof p.name === 'string')) {
        throw new Error('El archivo no tiene el formato de productos esperado.')
      }
      if (confirm(`Se reemplazarán los ${products.length} productos actuales por ${data.length} del archivo. ¿Continuar?`)) {
        await run('import', async () => {
          setProducts(await adminApi.importAll(data))
          setNotice('imported')
        })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el archivo')
    }
  }

  const visible = products.filter((p) => !p.hidden).length

  if (loading) {
    return <div className="empty"><p className="muted">Cargando productos…</p></div>
  }

  return (
    <>
      <div className="admin-title">
        <div>
          <h1>Productos</h1>
          <p className="muted">Administra las figuras y productos que se muestran en la tienda.</p>
        </div>
        <Link to="/admin/productos/nuevo" className="btn btn-primary">
          <Icon name="plus" size={18} /> Nuevo producto
        </Link>
      </div>

      <div className="admin-stats">
        <div><strong>{products.length}</strong><span>en total</span></div>
        <div><strong>{visible}</strong><span>visibles en tienda</span></div>
        <div><strong>{products.length - visible}</strong><span>ocultos</span></div>
        <div><strong>{products.filter((p) => !p.stock).length}</strong><span>agotados</span></div>
      </div>

      {notice === 'saved' && saved && !error && (
        <div className="alert alert-ok">
          {createdId ? (
            <>
              Se creó “{saved}” con stock 0.{' '}
              <Link to={`/admin/entregas?producto=${encodeURIComponent(createdId)}`}>
                <strong>Entregar las unidades impresas →</strong>
              </Link>
            </>
          ) : (
            <>Se guardó “{saved}”.</>
          )}
        </div>
      )}
      {notice === 'imported' && !error && <div className="alert alert-ok">Catálogo importado correctamente.</div>}
      {error && <div className="alert">{error}</div>}

      <div className="admin-toolbar">
        <div className="search admin-search">
          <Icon name="search" size={18} />
          <input
            type="search"
            placeholder="Buscar por nombre…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Buscar productos"
          />
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filtrar por categoría">
          <option value="">Todas las categorías</option>
          {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
        </select>
        {/* En el celular no se ven los títulos de la tabla: el orden se elige aquí */}
        <select
          className="sort-select"
          value={sort ? `${sort.key}:${sort.dir}` : ''}
          onChange={(e) => {
            const [key, dir] = e.target.value.split(':') as [SortKey, 'asc' | 'desc']
            setSort(e.target.value ? { key, dir } : null)
          }}
          aria-label="Ordenar productos"
        >
          {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <label className="toolbar-check">
          <input type="checkbox" checked={hideHidden} onChange={(e) => onHideHidden(e.target.checked)} />
          No mostrar ocultos{hiddenMatches > 0 && <span className="muted">({hiddenMatches})</span>}
        </label>
        <div className="admin-toolbar-actions">
          <button className="btn btn-ghost btn-sm" onClick={onExport} title="Descargar respaldo en JSON">
            <Icon name="download" size={16} /> Exportar
          </button>
          <button className="btn btn-ghost btn-sm" onClick={() => fileInput.current?.click()} title="Cargar respaldo JSON">
            <Icon name="upload" size={16} /> Importar
          </button>
          <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={onImport} />
        </div>
      </div>

      {list.length === 0 ? (
        <div className="empty">
          <Icon name="image" size={36} />
          {matches.length > 0 ? (
            <>
              <p className="muted">
                {hiddenMatches === 1 ? 'Hay 1 producto que coincide, pero está oculto.' : `Hay ${hiddenMatches} productos que coinciden, pero están ocultos.`}
              </p>
              <button type="button" className="btn btn-primary" onClick={() => onHideHidden(false)}>Mostrar ocultos</button>
            </>
          ) : products.length > 0 ? (
            <p className="muted">Ningún producto coincide con la búsqueda.</p>
          ) : (
            <>
              <p className="muted">Aún no tienes productos.</p>
              <Link to="/admin/productos/nuevo" className="btn btn-primary">Crear el primero</Link>
            </>
          )}
        </div>
      ) : (
        <div className="admin-table" role="table" aria-label="Lista de productos">
          <div className="admin-row admin-row-head" role="row">
            {sortHeader('name', 'Producto')}
            {sortHeader('category', 'Categoría')}
            {sortHeader('price', 'Precio')}
            {sortHeader('stock', 'Stock')}
            {sortHeader('status', 'Estado')}
            <span role="columnheader" className="right">Acciones</span>
          </div>
          {list.map((p) => (
            <div key={p.id} className={`admin-row ${p.hidden ? 'is-hidden' : ''}`} role="row">
              <div className="admin-product" role="cell">
                <div className="admin-thumb"><ProductImage product={p} /></div>
                <div>
                  <Link to={`/admin/productos/${p.id}/editar`} className="admin-name">{p.name}</Link>
                  <span className="muted small">
                    {p.material}
                    {p.heightCm ? ` · ${p.heightCm} cm` : ''} · {p.images?.length ?? 0} fotos
                  </span>
                </div>
              </div>
              <span role="cell" className="admin-cell-cat" title={productCategories(p).map((c) => getCategory(c)?.name ?? c).join(', ')}>
                {getCategory(p.category)?.name ?? '—'}
                {productCategories(p).length > 1 && <span className="muted small"> +{productCategories(p).length - 1}</span>}
              </span>
              <span role="cell" className="admin-cell-price">
                <strong>{formatPrice(p.price)}</strong>
                {p.oldPrice && <s className="muted small">{formatPrice(p.oldPrice)}</s>}
                <ProfitHint product={p} settings={costSettings} />
              </span>
              <span role="cell">
                {/* El stock no se edita a mano: solo suben las entregas aceptadas (y bajan las ventas) */}
                <Link
                  to={`/admin/entregas?producto=${encodeURIComponent(p.id)}`}
                  className={`stock-view ${!p.stock ? 'is-out' : (p.stock ?? 0) <= LOW_STOCK ? 'is-low' : ''}`}
                  title="El stock sube con entregas. Clic para entregar unidades"
                >
                  <strong>{p.stock ?? 0}</strong> u.
                  <Icon name="truck" size={14} />
                </Link>
              </span>
              <span role="cell" className="admin-badges">
                {p.hidden ? <span className="tag tag-muted">Oculto</span> : <span className="tag tag-ok">Visible</span>}
                {!p.stock ? (
                  <span className="tag tag-out">Agotado</span>
                ) : p.stock <= LOW_STOCK && (
                  <span className="tag tag-low">Stock bajo</span>
                )}
                {p.isNew && <span className="tag tag-new">Nuevo</span>}
                {p.bestSeller && <span className="tag tag-sale">Top</span>}
              </span>
              <span role="cell" className="admin-actions">
                <Link
                  to={`/admin/entregas?producto=${encodeURIComponent(p.id)}`}
                  className="icon-btn"
                  title="Entregar unidades"
                  aria-label={`Entregar unidades de ${p.name}`}
                >
                  <Icon name="truck" size={18} />
                </Link>
                <button
                  className="icon-btn"
                  disabled={busyId === p.id}
                  onClick={() => onToggleHidden(p)}
                  title={p.hidden ? 'Mostrar en tienda' : 'Ocultar de la tienda'}
                  aria-label={p.hidden ? 'Mostrar en tienda' : 'Ocultar de la tienda'}
                >
                  <Icon name={p.hidden ? 'eyeOff' : 'eye'} size={18} />
                </button>
                <Link to={`/admin/ventas/nueva?producto=${encodeURIComponent(p.id)}`} className="icon-btn" title="Registrar venta" aria-label="Registrar venta">
                  <Icon name="receipt" size={18} />
                </Link>
                <Link to={`/admin/productos/${p.id}/editar`} className="icon-btn" title="Editar" aria-label="Editar">
                  <Icon name="edit" size={18} />
                </Link>
                <button className="icon-btn danger" disabled={busyId === p.id} onClick={() => onDelete(p)} title="Eliminar" aria-label="Eliminar">
                  <Icon name="trash" size={18} />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  )
}
