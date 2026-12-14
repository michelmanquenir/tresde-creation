import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { LOW_STOCK, formatPrice, productCategories, type Product } from '../data/catalog'
import { adminApi } from '../api/products'
import { salesApi, type Sale } from '../api/sales'
import { deliveriesApi } from '../api/deliveries'
import { useCostSettings } from '../api/settings'
import { useCategories } from '../context/CategoriesContext'
import { useAuth } from '../context/AuthContext'
import { useProducts } from '../context/ProductsContext'
import { computeCost, formatCost, type CostSettings } from '../utils/pricing'
import {
  PERIODS,
  customRange,
  periodRange,
  saleCost,
  saleProfit,
  saleRevenue,
  toInputDate,
  type PeriodKey,
} from '../utils/salesStats'
import Icon from '../components/Icon'
import ProductImage from '../components/ProductImage'

// Inventario: qué hay en bodega (y cuánto vale) y cómo se movió cada producto en el período elegido.
// La "materia prima" es filamento + accesorios, igual que en las ventas (la luz no se cuenta).

type Row = {
  id: string
  product?: Product // no viene si el producto se eliminó (solo quedan sus ventas)
  name: string
  stock: number
  incoming: number // unidades en entregas pendientes de aceptar
  price: number
  unitMaterial: number | null // null: el producto no tiene costos cargados
  stockValue: number
  stockMaterial: number | null
  stockProfit: number | null
  sold: number
  revenue: number
  soldMaterial: number
  profit: number
  salesWithoutCost: number
}

type SortKey = 'name' | 'stock' | 'stockValue' | 'stockMaterial' | 'stockProfit' | 'sold' | 'revenue' | 'soldMaterial' | 'profit'
type StockFilter = '' | 'in' | 'low' | 'out' | 'noSales'

const COLUMNS: { key: SortKey; label: string; title: string; group: 'stock' | 'sales' }[] = [
  { key: 'stock', label: 'Stock', title: 'Unidades disponibles (y por recibir en entregas pendientes)', group: 'stock' },
  { key: 'stockValue', label: 'Valor venta', title: 'Stock × precio actual', group: 'stock' },
  { key: 'stockMaterial', label: 'Materia prima', title: 'Stock × materia prima por unidad (filamento + accesorios)', group: 'stock' },
  { key: 'stockProfit', label: 'Ganancia esperada', title: 'Lo que ganarías si vendes todo el stock al precio actual (descontando materia prima y % de la máquina)', group: 'stock' },
  { key: 'sold', label: 'Vendidas', title: 'Unidades vendidas en el período', group: 'sales' },
  { key: 'revenue', label: 'Ingresos', title: 'Lo cobrado en el período', group: 'sales' },
  { key: 'soldMaterial', label: 'Materia prima', title: 'Materia prima de lo vendido en el período', group: 'sales' },
  { key: 'profit', label: 'Ganancia', title: 'Ganancia de lo vendido en el período (después de materia prima y % de la máquina)', group: 'sales' },
]

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Materia prima por unidad (filamento + accesorios), como se congela al vender. */
function unitMaterial(p: Product, s: CostSettings | null): number | null {
  if (!s) return null
  const c = computeCost(p.cost, p.material, s)
  return c ? c.filament + c.accessories : null
}

function buildRows(products: Product[], sales: Sale[], incoming: Map<string, number>, settings: CostSettings | null): Row[] {
  const reservePct = settings?.machineReservePercent ?? 0
  const rows = new Map<string, Row>()
  for (const p of products) {
    const stock = p.stock ?? 0
    const mat = unitMaterial(p, settings)
    rows.set(p.id, {
      id: p.id,
      product: p,
      name: p.name,
      stock,
      incoming: incoming.get(p.id) ?? 0,
      price: p.price,
      unitMaterial: mat,
      stockValue: stock * p.price,
      stockMaterial: mat === null ? null : stock * mat,
      stockProfit: mat === null ? null : stock * (p.price - mat - (p.price * reservePct) / 100),
      sold: 0,
      revenue: 0,
      soldMaterial: 0,
      profit: 0,
      salesWithoutCost: 0,
    })
  }
  for (const s of sales) {
    const id = s.productId && rows.has(s.productId) ? s.productId : `eliminado:${s.productId ?? s.productName}`
    let row = rows.get(id)
    if (!row) {
      row = {
        id, name: s.productName, stock: 0, incoming: 0, price: s.unitPrice, unitMaterial: null,
        stockValue: 0, stockMaterial: 0, stockProfit: 0, sold: 0, revenue: 0, soldMaterial: 0, profit: 0, salesWithoutCost: 0,
      }
      rows.set(id, row)
    }
    row.sold += s.quantity
    row.revenue += saleRevenue(s)
    const cost = saleCost(s)
    const profit = saleProfit(s)
    if (cost === null || profit === null) row.salesWithoutCost++
    else {
      row.soldMaterial += cost
      row.profit += profit
    }
  }
  return [...rows.values()]
}

export default function AdminInventory() {
  const settings = useCostSettings()
  const { categories, getCategory } = useCategories()
  const [products, setProducts] = useState<Product[] | null>(null)
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [incoming, setIncoming] = useState<Map<string, number>>(new Map())
  const [error, setError] = useState('')

  const [period, setPeriod] = useState<PeriodKey | 'custom'>('month')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [stockFilter, setStockFilter] = useState<StockFilter>('')
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'stockValue', desc: true })

  // Ajuste manual de stock (solo administrador): draft guarda la cantidad nueva escrita por producto.
  const { session } = useAuth()
  const isAdmin = session?.role === 'ADMIN'
  const { reload: reloadStore } = useProducts()
  const [adjusting, setAdjusting] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [savingStock, setSavingStock] = useState(false)
  const [notice, setNotice] = useState('')

  const range = useMemo(
    () => (period === 'custom' ? customRange(customFrom, customTo) : periodRange(period)),
    [period, customFrom, customTo],
  )

  useEffect(() => {
    adminApi.list().then(setProducts).catch((e) => setError(e instanceof Error ? e.message : 'No se pudieron cargar los productos.'))
    deliveriesApi
      .list('PENDING')
      .then((list) => {
        const map = new Map<string, number>()
        list.forEach((d) => d.items.forEach((i) => i.productId && map.set(i.productId, (map.get(i.productId) ?? 0) + i.quantity)))
        setIncoming(map)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    let cancelled = false
    setSales(null)
    salesApi
      .list(range.from, range.to)
      .then((list) => !cancelled && setSales(list))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : 'No se pudieron cargar las ventas.'))
    return () => {
      cancelled = true
    }
  }, [range])

  const openCustom = () => {
    if (period === 'custom') return
    const today = new Date()
    setCustomFrom(toInputDate(range.from ?? new Date(today.getFullYear(), today.getMonth(), 1)))
    setCustomTo(toInputDate(range.to && range.to <= today ? new Date(range.to.getTime() - 1) : today))
    setPeriod('custom')
  }

  const rows = useMemo(
    () => (products ? buildRows(products, sales ?? [], incoming, settings) : []),
    [products, sales, incoming, settings],
  )

  const list = useMemo(() => {
    const q = norm(query.trim())
    const filtered = rows.filter((r) => {
      if (q && !norm(r.name).includes(q)) return false
      if (category && !(r.product && productCategories(r.product).includes(category))) return false
      if (stockFilter === 'in' && r.stock <= 0) return false
      if (stockFilter === 'low' && !(r.stock > 0 && r.stock <= LOW_STOCK)) return false
      if (stockFilter === 'out' && (r.stock > 0 || !r.product)) return false
      if (stockFilter === 'noSales' && (r.sold > 0 || !r.product)) return false
      return true
    })
    const dir = sort.desc ? -1 : 1
    return filtered.sort((a, b) => {
      if (sort.key === 'name') return dir * a.name.localeCompare(b.name, 'es')
      const va = a[sort.key] ?? -Infinity
      const vb = b[sort.key] ?? -Infinity
      return va === vb ? a.name.localeCompare(b.name, 'es') : dir * (va - vb)
    })
  }, [rows, query, category, stockFilter, sort])

  // Totales de lo que se está viendo (respetan búsqueda y filtros)
  const t = useMemo(() => {
    const sum = (f: (r: Row) => number | null) => list.reduce((acc, r) => acc + (f(r) ?? 0), 0)
    return {
      products: list.filter((r) => r.product).length,
      stock: sum((r) => r.stock),
      incoming: sum((r) => r.incoming),
      stockValue: sum((r) => r.stockValue),
      stockMaterial: sum((r) => r.stockMaterial),
      stockProfit: sum((r) => r.stockProfit),
      withoutCost: list.filter((r) => r.product && r.unitMaterial === null && r.stock > 0).length,
      sold: sum((r) => r.sold),
      revenue: sum((r) => r.revenue),
      soldMaterial: sum((r) => r.soldMaterial),
      profit: sum((r) => r.profit),
      salesWithoutCost: sum((r) => r.salesWithoutCost),
    }
  }, [list])

  const onSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'name' }))

  // Cambios válidos del ajuste: solo productos cuya cantidad escrita difiere de la actual
  const changes = useMemo(() => {
    if (!adjusting || !products) return []
    return products.flatMap((p) => {
      const raw = draft[p.id]
      if (raw === undefined || raw.trim() === '') return []
      const n = Number(raw)
      if (!Number.isInteger(n) || n < 0 || n > 100000) return []
      return n === (p.stock ?? 0) ? [] : [{ productId: p.id, name: p.name, from: p.stock ?? 0, stock: n }]
    })
  }, [adjusting, products, draft])
  const invalidDraft = useMemo(
    () => Object.values(draft).some((raw) => raw.trim() !== '' && !(Number.isInteger(Number(raw)) && Number(raw) >= 0 && Number(raw) <= 100000)),
    [draft],
  )

  const startAdjust = () => {
    setDraft({})
    setNotice('')
    setAdjusting(true)
  }
  const cancelAdjust = () => {
    if (changes.length && !confirm('¿Descartar los cambios de stock sin guardar?')) return
    setAdjusting(false)
    setDraft({})
  }
  /** Reinicio: deja en 0 los productos que se están viendo (respeta búsqueda y filtros). */
  const zeroVisible = () =>
    setDraft((d) => {
      const next = { ...d }
      list.forEach((r) => r.product && (next[r.id] = '0'))
      return next
    })

  const saveAdjust = async () => {
    if (!changes.length || invalidDraft) return
    const before = changes.reduce((a, c) => a + c.from, 0)
    const after = changes.reduce((a, c) => a + c.stock, 0)
    const preview = changes.slice(0, 8).map((c) => `• ${c.name}: ${c.from} → ${c.stock}`).join('\n')
    const more = changes.length > 8 ? `\n…y ${changes.length - 8} más` : ''
    const pending = t.incoming ? `\n\nOjo: hay ${t.incoming} unidades en entregas pendientes; si las aceptas después, se sumarán a estas cantidades.` : ''
    if (!confirm(`¿Ajustar el stock de ${changes.length} ${changes.length === 1 ? 'producto' : 'productos'}? (${before} → ${after} unidades)\n\n${preview}${more}${pending}\n\nNo modifica ventas ni entregas ya registradas.`)) return
    setSavingStock(true)
    setError('')
    try {
      const updated = await adminApi.adjustStock(changes.map(({ productId, stock }) => ({ productId, stock })))
      const byId = new Map(updated.map((p) => [p.id, p]))
      setProducts((list) => list && list.map((p) => byId.get(p.id) ?? p))
      setAdjusting(false)
      setDraft({})
      setNotice(`Stock actualizado en ${updated.length} ${updated.length === 1 ? 'producto' : 'productos'}.`)
      reloadStore()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo ajustar el stock.')
    } finally {
      setSavingStock(false)
    }
  }

  const onExport = () => {
    const head = ['Producto', 'Categoría', 'Precio', 'Stock', 'Por recibir', 'Valor venta stock', 'Materia prima unitaria', 'Materia prima stock', 'Ganancia esperada stock', 'Vendidas', 'Ingresos', 'Materia prima vendida', 'Ganancia']
    const n = (v: number | null) => (v === null ? '' : String(Math.round(v)))
    const lines = list.map((r) => [
      r.name + (r.product ? '' : ' (eliminado)'),
      r.product ? getCategory(r.product.category)?.name ?? r.product.category : '',
      n(r.price), n(r.stock), n(r.incoming), n(r.stockValue), n(r.unitMaterial), n(r.stockMaterial), n(r.stockProfit),
      n(r.sold), n(r.revenue), n(r.soldMaterial), n(r.profit),
    ])
    const csv = [head, ...lines].map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
    a.download = `inventario-${toInputDate(new Date())}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const money = (v: number | null) => (v === null ? <span className="muted" title="Este producto no tiene costos cargados">—</span> : formatPrice(Math.round(v)))
  const periodLabel = period === 'custom' ? 'el rango elegido' : PERIODS.find((p) => p.key === period)?.label.toLowerCase()

  if (!products && !error) return <div className="empty"><p className="muted">Cargando inventario…</p></div>

  return (
    <>
      <div className="admin-title">
        <div>
          <h1>Inventario</h1>
          <p className="muted">Lo que tienes en stock, cuánto vale y cómo se vendió cada producto.</p>
        </div>
        <div className="admin-toolbar-actions">
          {isAdmin && !adjusting && (
            <button className="btn btn-ghost btn-sm" onClick={startAdjust} disabled={!products?.length}>
              <Icon name="edit" size={16} /> Ajustar stock
            </button>
          )}
          <button className="btn btn-ghost btn-sm" onClick={onExport} disabled={!list.length}>
            <Icon name="download" size={16} /> Exportar CSV
          </button>
          <Link to="/admin/entregas" className="btn btn-primary btn-sm">
            <Icon name="truck" size={16} /> Entregar unidades
          </Link>
        </div>
      </div>

      {error && <div className="alert">{error}</div>}
      {notice && <div className="alert alert-ok" role="status">{notice}</div>}

      {adjusting && (
        <div className="inv-adjust" role="region" aria-label="Ajuste de stock">
          <div>
            <strong>Ajuste de stock</strong>
            <p className="muted small">
              Escribe la cantidad real de cada producto en la columna Stock. Para reiniciar la mercadería usa «Poner en 0» y luego
              anota lo que tienes. Solo cambia el stock: las ventas y entregas registradas no se tocan.
            </p>
          </div>
          <div className="inv-adjust-actions">
            <button className="btn btn-ghost btn-sm" onClick={zeroVisible} disabled={savingStock}>
              Poner en 0 {t.products === (products?.length ?? 0) ? 'todos' : `los ${t.products} filtrados`}
            </button>
            <button className="btn btn-ghost btn-sm" onClick={cancelAdjust} disabled={savingStock}>Cancelar</button>
            <button className="btn btn-primary btn-sm" onClick={saveAdjust} disabled={savingStock || !changes.length || invalidDraft}>
              {savingStock ? 'Guardando…' : `Guardar${changes.length ? ` (${changes.length})` : ''}`}
            </button>
          </div>
          {invalidDraft && <p className="inv-adjust-error small">Hay cantidades no válidas: usa números enteros desde 0.</p>}
        </div>
      )}

      <h2 className="inv-section-title">En bodega ahora</h2>
      <div className="admin-stats inv-stats">
        <div>
          <span>Unidades en stock</span>
          <strong>{t.stock.toLocaleString('es-CL')}</strong>
          <span className="muted small">{t.products} productos{t.incoming ? ` · ${t.incoming} por recibir` : ''}</span>
        </div>
        <div>
          <span>Valor a precio de venta</span>
          <strong>{formatPrice(Math.round(t.stockValue))}</strong>
          <span className="muted small">si vendes todo al precio actual</span>
        </div>
        <div>
          <span>Materia prima en stock</span>
          <strong>{formatPrice(Math.round(t.stockMaterial))}</strong>
          <span className="muted small">filamento + accesorios invertidos</span>
        </div>
        <div className="is-profit">
          <span>Ganancia esperada</span>
          <strong>{formatPrice(Math.round(t.stockProfit))}</strong>
          <span className="muted small">
            {t.withoutCost ? `${t.withoutCost} con stock sin costos (no suman)` : `ya descontado el ${settings?.machineReservePercent ?? 0}% de la máquina`}
          </span>
        </div>
      </div>

      <h2 className="inv-section-title">Ventas de {periodLabel}</h2>
      <div className="chips sales-periods" role="group" aria-label="Período de ventas">
        {PERIODS.map((p) => (
          <button key={p.key} className={`chip sm ${p.key === period ? 'active' : ''}`} aria-pressed={p.key === period} onClick={() => setPeriod(p.key)}>
            {p.label}
          </button>
        ))}
        <button className={`chip sm ${period === 'custom' ? 'active' : ''}`} aria-pressed={period === 'custom'} onClick={openCustom}>
          <Icon name="calendar" size={14} /> Rango de fechas
        </button>
      </div>
      {period === 'custom' && (
        <div className="sales-range" role="group" aria-label="Rango de fechas">
          <label>
            <span>Desde</span>
            <input type="date" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} />
          </label>
          <label>
            <span>Hasta</span>
            <input type="date" value={customTo} min={customFrom || undefined} onChange={(e) => setCustomTo(e.target.value)} />
          </label>
          <span className="muted small">Ambos días incluidos</span>
        </div>
      )}
      <div className="admin-stats inv-stats">
        <div>
          <span>Unidades vendidas</span>
          <strong>{sales ? t.sold.toLocaleString('es-CL') : '–'}</strong>
        </div>
        <div>
          <span>Ingresos</span>
          <strong>{sales ? formatPrice(Math.round(t.revenue)) : '–'}</strong>
        </div>
        <div>
          <span>Materia prima usada</span>
          <strong>{sales ? formatPrice(Math.round(t.soldMaterial)) : '–'}</strong>
        </div>
        <div className="is-profit">
          <span>Ganancia</span>
          <strong>{sales ? formatPrice(Math.round(t.profit)) : '–'}</strong>
          <span className="muted small">
            {t.salesWithoutCost
              ? `${t.salesWithoutCost} ${t.salesWithoutCost === 1 ? 'venta' : 'ventas'} sin costos (no suman)`
              : t.revenue ? `margen ${Math.round((t.profit / t.revenue) * 100)}%` : 'después de materia prima y máquina'}
          </span>
        </div>
      </div>

      <div className="admin-toolbar">
        <div className="search admin-search">
          <Icon name="search" size={18} />
          <input type="search" placeholder="Buscar producto…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Buscar producto" />
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filtrar por categoría">
          <option value="">Todas las categorías</option>
          {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
        </select>
        <select value={stockFilter} onChange={(e) => setStockFilter(e.target.value as StockFilter)} aria-label="Filtrar por stock">
          <option value="">Todo el stock</option>
          <option value="in">Con stock</option>
          <option value="low">Stock bajo (≤ {LOW_STOCK})</option>
          <option value="out">Agotados</option>
          <option value="noSales">Sin ventas en el período</option>
        </select>
      </div>

      {list.length === 0 ? (
        <div className="empty"><p className="muted">Ningún producto coincide con los filtros.</p></div>
      ) : (
        <div className="inv-table-wrap">
          <table className="inv-table">
            <thead>
              <tr className="inv-groups">
                <th />
                <th colSpan={4}>En bodega</th>
                <th colSpan={4}>Vendido en el período</th>
              </tr>
              <tr>
                <th>
                  <button className={`inv-sort ${sort.key === 'name' ? 'active' : ''}`} onClick={() => onSort('name')}>
                    Producto {sort.key === 'name' && (sort.desc ? '↓' : '↑')}
                  </button>
                </th>
                {COLUMNS.map((c) => (
                  <th key={c.key} className={`num ${c.key === 'sold' ? 'inv-split' : ''}`} title={c.title} aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                    <button className={`inv-sort ${sort.key === c.key ? 'active' : ''}`} onClick={() => onSort(c.key)}>
                      {c.label} {sort.key === c.key && (sort.desc ? '↓' : '↑')}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.map((r) => {
                const tone = !r.product ? '' : r.stock <= 0 ? 'is-out' : r.stock <= LOW_STOCK ? 'is-low' : ''
                return (
                  <tr key={r.id} className={r.product ? '' : 'is-deleted'}>
                    <td>
                      <div className="admin-product">
                        <div className="admin-thumb inv-thumb">{r.product ? <ProductImage product={r.product} /> : <Icon name="image" size={18} />}</div>
                        <div>
                          {r.product ? (
                            <Link to={`/admin/productos/${r.id}/editar`} className="admin-name">{r.name}</Link>
                          ) : (
                            <span className="admin-name">{r.name}</span>
                          )}
                          <span className="muted small">
                            {r.product ? (
                              <>
                                {formatPrice(r.price)}
                                {r.unitMaterial !== null && <> · materia {formatCost(r.unitMaterial)}/u</>}
                                {r.product.hidden && ' · oculto'}
                              </>
                            ) : 'Producto eliminado'}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="num">
                      {r.product && adjusting ? (
                        <label className={`inv-stock-input ${draft[r.id] !== undefined && draft[r.id].trim() !== '' && Number(draft[r.id]) !== r.stock ? 'is-changed' : ''}`}>
                          <span className="sr-only">Stock nuevo de {r.name}</span>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={0}
                            max={100000}
                            step={1}
                            placeholder={String(r.stock)}
                            value={draft[r.id] ?? ''}
                            onChange={(e) => setDraft((d) => ({ ...d, [r.id]: e.target.value }))}
                            onFocus={(e) => e.target.select()}
                            disabled={savingStock}
                          />
                          {draft[r.id] !== undefined && draft[r.id].trim() !== '' && Number(draft[r.id]) !== r.stock && (
                            <span className="inv-stock-was">antes {r.stock}</span>
                          )}
                        </label>
                      ) : r.product ? (
                        <Link to={`/admin/entregas?producto=${encodeURIComponent(r.id)}`} className={`stock-view ${tone}`} title="Entregar unidades">
                          <strong>{r.stock}</strong> u.
                        </Link>
                      ) : '—'}
                      {r.incoming > 0 && <span className="inv-incoming" title="En entregas pendientes de aceptar">+{r.incoming} por recibir</span>}
                    </td>
                    <td className="num">{r.product ? formatPrice(r.stockValue) : '—'}</td>
                    <td className="num">{r.product ? money(r.stockMaterial) : '—'}</td>
                    <td className="num inv-profit">{r.product ? money(r.stockProfit) : '—'}</td>
                    <td className="num inv-split">{sales ? (r.sold || <span className="muted">0</span>) : '–'}</td>
                    <td className="num">{sales ? (r.revenue ? formatPrice(r.revenue) : <span className="muted">—</span>) : '–'}</td>
                    <td className="num">{sales ? (r.sold ? formatPrice(Math.round(r.soldMaterial)) : <span className="muted">—</span>) : '–'}</td>
                    <td className="num inv-profit">
                      {sales ? (r.sold ? formatPrice(Math.round(r.profit)) : <span className="muted">—</span>) : '–'}
                      {r.salesWithoutCost > 0 && <span className="muted small" title="Ventas sin costos no suman ganancia"> *</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>Total ({list.length})</td>
                <td className="num">{t.stock} u.</td>
                <td className="num">{formatPrice(Math.round(t.stockValue))}</td>
                <td className="num">{formatPrice(Math.round(t.stockMaterial))}</td>
                <td className="num inv-profit">{formatPrice(Math.round(t.stockProfit))}</td>
                <td className="num inv-split">{t.sold}</td>
                <td className="num">{formatPrice(Math.round(t.revenue))}</td>
                <td className="num">{formatPrice(Math.round(t.soldMaterial))}</td>
                <td className="num inv-profit">{formatPrice(Math.round(t.profit))}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="muted small inv-note">
        Materia prima = filamento + accesorios. La ganancia descuenta la materia prima y el % de la máquina. Las ventas usan el precio y costo que tenían al venderse; el stock usa los actuales.
      </p>
    </>
  )
}
