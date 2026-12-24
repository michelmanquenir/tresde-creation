import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../data/catalog'
import { PAYMENT_METHODS, paymentLabel, salesApi, type Sale } from '../api/sales'
import { useCategories } from '../context/CategoriesContext'
import { formatCost } from '../utils/pricing'
import { PERIODS, customRange, orderKey, periodRange, saleProfit, saleRevenue, toInputDate, type PeriodKey } from '../utils/salesStats'
import Icon from '../components/Icon'

// Detalle de ventas: cuántas unidades se vendieron de cada producto (o categoría, o color),
// con filtros por fechas, categoría, vendedor, canal y pago.

type GroupBy = 'product' | 'color' | 'category'
const GROUPS: { key: GroupBy; label: string }[] = [
  { key: 'product', label: 'Producto' },
  { key: 'color', label: 'Producto y color' },
  { key: 'category', label: 'Categoría' },
]

type Row = {
  key: string
  name: string
  color?: string
  sub?: string // categoría (o cantidad de productos, al agrupar por categoría)
  units: number
  orders: Set<string>
  revenue: number
  profit: number | null
  withoutCost: number
  last: number // última venta (ms)
}

type SortKey = 'name' | 'units' | 'orders' | 'revenue' | 'profit' | 'avg' | 'last'
const FIRST_DIR: Record<SortKey, 'asc' | 'desc'> = { name: 'asc', units: 'desc', orders: 'desc', revenue: 'desc', profit: 'desc', avg: 'desc', last: 'desc' }

const dateFmt = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', year: 'numeric' })
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export default function AdminSalesDetail() {
  const { getCategory } = useCategories()
  const [period, setPeriod] = useState<PeriodKey | 'custom'>('month')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [error, setError] = useState('')
  const [groupBy, setGroupBy] = useState<GroupBy>('product')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [seller, setSeller] = useState('')
  const [channel, setChannel] = useState('')
  const [payment, setPayment] = useState('')
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'units', dir: 'desc' })

  const range = useMemo(
    () => (period === 'custom' ? customRange(customFrom, customTo) : periodRange(period)),
    [period, customFrom, customTo],
  )
  const openCustom = () => {
    if (period === 'custom') return
    const today = new Date()
    setCustomFrom(toInputDate(range.from ?? new Date(today.getFullYear(), today.getMonth(), 1)))
    setCustomTo(toInputDate(range.to && range.to <= today ? new Date(range.to.getTime() - 1) : today))
    setPeriod('custom')
  }

  useEffect(() => {
    let cancelled = false
    setSales(null)
    salesApi
      .list(range.from, range.to)
      .then((list) => !cancelled && (setSales(list), setError('')))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : 'No se pudieron cargar las ventas.'))
    return () => {
      cancelled = true
    }
  }, [range])

  const all = sales ?? []
  const catName = (slug?: string) => (slug ? getCategory(slug)?.name ?? slug : 'Sin categoría')

  // Opciones de los filtros, sacadas de las ventas del período
  const options = useMemo(() => {
    const uniq = (values: (string | undefined)[]) => [...new Set(values.filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b, 'es'))
    const sellers = new Map<string, string>()
    all.forEach((s) => s.soldBy && sellers.set(s.soldBy, s.soldByName ?? s.soldBy))
    return {
      categories: uniq(all.map((s) => s.category)),
      channels: uniq(all.map((s) => s.channel)),
      sellers: [...sellers.entries()].sort((a, b) => a[1].localeCompare(b[1], 'es')),
      hasNoSeller: all.some((s) => !s.soldBy),
    }
  }, [all])

  const q = norm(query.trim())
  const filtered = all.filter(
    (s) =>
      (!category || (category === '-' ? !s.category : s.category === category)) &&
      (!seller || (seller === '-' ? !s.soldBy : s.soldBy === seller)) &&
      (!channel || (channel === '-' ? !s.channel : s.channel === channel)) &&
      (!payment || (payment === '-' ? !s.paymentMethod : s.paymentMethod === payment)) &&
      (!q || norm(`${s.productName} ${s.color ?? ''} ${catName(s.category)}`).includes(q)),
  )

  const rows = useMemo(() => {
    const map = new Map<string, Row & { products?: Set<string> }>()
    for (const s of filtered) {
      const product = s.productId ?? s.productName
      const key = groupBy === 'category' ? s.category ?? '-' : groupBy === 'color' ? `${product}|${s.color ?? ''}` : product
      const r =
        map.get(key) ??
        {
          key,
          name: groupBy === 'category' ? catName(s.category) : s.productName,
          color: groupBy === 'color' ? s.color : undefined,
          sub: groupBy === 'category' ? undefined : catName(s.category),
          units: 0,
          orders: new Set<string>(),
          revenue: 0,
          profit: 0,
          withoutCost: 0,
          last: 0,
          products: new Set<string>(),
        }
      r.units += s.quantity
      r.orders.add(orderKey(s))
      r.revenue += saleRevenue(s)
      const p = saleProfit(s)
      if (p === null) r.withoutCost += s.quantity
      else if (r.profit !== null) r.profit += p
      r.last = Math.max(r.last, new Date(s.soldAt).getTime())
      r.products?.add(product)
      map.set(key, r)
    }
    const list = [...map.values()].map((r) => {
      // Si ninguna venta del grupo tiene costo, no se muestra ganancia
      if (r.withoutCost === r.units) r.profit = null
      if (groupBy === 'category') r.sub = `${r.products!.size} ${r.products!.size === 1 ? 'producto' : 'productos'}`
      return r as Row
    })
    const val: Record<SortKey, (r: Row) => number | string> = {
      name: (r) => r.name,
      units: (r) => r.units,
      orders: (r) => r.orders.size,
      revenue: (r) => r.revenue,
      profit: (r) => r.profit ?? -Infinity,
      avg: (r) => r.revenue / r.units,
      last: (r) => r.last,
    }
    const sign = sort.dir === 'asc' ? 1 : -1
    return list.sort((a, b) => {
      const va = val[sort.key](a)
      const vb = val[sort.key](b)
      const c = typeof va === 'string' ? va.localeCompare(vb as string, 'es') : va - (vb as number)
      return sign * c || a.name.localeCompare(b.name, 'es')
    })
  }, [filtered, groupBy, sort])

  const totalUnits = rows.reduce((s, r) => s + r.units, 0)
  const totalRevenue = rows.reduce((s, r) => s + r.revenue, 0)
  const totalOrders = new Set(filtered.map(orderKey)).size
  const knownProfit = filtered.reduce((s, x) => s + (saleProfit(x) ?? 0), 0)
  const noCostUnits = filtered.reduce((s, x) => s + (saleProfit(x) === null ? x.quantity : 0), 0)
  const maxUnits = Math.max(1, ...rows.map((r) => r.units))
  const activeFilters = [category, seller, channel, payment, query.trim()].filter(Boolean).length

  const clearFilters = () => {
    setCategory('')
    setSeller('')
    setChannel('')
    setPayment('')
    setQuery('')
  }

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: FIRST_DIR[key] }))
  const th = (key: SortKey, label: string, className = '') => {
    const active = sort.key === key
    return (
      <span role="columnheader" className={className} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className={`sort-th ${active ? 'is-active' : ''}`} onClick={() => toggleSort(key)}>
          {label}
          <span className="sort-arrow" aria-hidden="true">{active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
        </button>
      </span>
    )
  }

  const periodText =
    range.from || range.to
      ? `${range.from ? dateFmt.format(range.from) : 'el inicio'} al ${range.to ? dateFmt.format(new Date(range.to.getTime() - 1)) : 'hoy'}`
      : 'todas las fechas'

  const onExport = () => {
    const head = [GROUPS.find((g) => g.key === groupBy)!.label, ...(groupBy === 'color' ? ['Color'] : []), groupBy === 'category' ? 'Productos' : 'Categoría', 'Unidades', 'Ventas', 'Ingresos', 'Ganancia', 'Precio promedio', 'Última venta']
    const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`
    const lines = rows.map((r) =>
      [r.name, ...(groupBy === 'color' ? [r.color ?? ''] : []), r.sub ?? '', r.units, r.orders.size, Math.round(r.revenue), r.profit === null ? '' : Math.round(r.profit), Math.round(r.revenue / r.units), dateFmt.format(new Date(r.last))]
        .map(cell)
        .join(';'),
    )
    const blob = new Blob(['\uFEFF' + [head.map(cell).join(';'), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `detalle-ventas-${groupBy}-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <>
      <div className="admin-title">
        <div>
          <Link to="/admin/ventas" className="back-link"><Icon name="back" size={16} /> Ventas</Link>
          <h1>Detalle de ventas</h1>
          <p className="muted">Cuántas unidades vendiste de cada producto, por fechas y filtros.</p>
        </div>
        {rows.length > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onExport}>
            <Icon name="download" size={16} /> Exportar CSV
          </button>
        )}
      </div>

      {error && <div className="alert">{error}</div>}

      <div className="chips sales-periods" role="group" aria-label="Período">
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

      <div className="sd-filters">
        <div className="search admin-search">
          <Icon name="search" size={18} />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar producto (ej: monster)…" aria-label="Buscar producto" />
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoría">
          <option value="">Todas las categorías</option>
          {options.categories.map((c) => <option key={c} value={c}>{catName(c)}</option>)}
          {all.some((s) => !s.category) && <option value="-">Sin categoría</option>}
        </select>
        <select value={channel} onChange={(e) => setChannel(e.target.value)} aria-label="Canal">
          <option value="">Todos los canales</option>
          {options.channels.map((c) => <option key={c} value={c}>{c}</option>)}
          {all.some((s) => !s.channel) && <option value="-">Sin canal</option>}
        </select>
        <select value={payment} onChange={(e) => setPayment(e.target.value)} aria-label="Método de pago">
          <option value="">Todos los pagos</option>
          {PAYMENT_METHODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          {all.some((s) => !s.paymentMethod) && <option value="-">{paymentLabel(undefined)}</option>}
        </select>
        {(options.sellers.length > 1 || options.hasNoSeller) && (
          <select value={seller} onChange={(e) => setSeller(e.target.value)} aria-label="Vendedor">
            <option value="">Todos los vendedores</option>
            {options.sellers.map(([u, n]) => <option key={u} value={u}>{n}</option>)}
            {options.hasNoSeller && <option value="-">Sin vendedor (antiguas)</option>}
          </select>
        )}
        {activeFilters > 0 && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
            <Icon name="close" size={14} /> Quitar filtros
          </button>
        )}
      </div>

      <div className="admin-stats sales-stats">
        <div>
          <span>Unidades vendidas</span>
          <strong>{sales ? totalUnits : '–'}</strong>
          <span className="muted small">{rows.length} {groupBy === 'category' ? (rows.length === 1 ? 'categoría' : 'categorías') : rows.length === 1 ? 'producto distinto' : 'productos distintos'}</span>
        </div>
        <div>
          <span>Ventas</span>
          <strong>{sales ? totalOrders : '–'}</strong>
          <span className="muted small">{totalOrders ? `${(totalUnits / totalOrders).toFixed(1).replace('.0', '')} u. por venta` : periodText}</span>
        </div>
        <div>
          <span>Ingresos</span>
          <strong>{sales ? formatPrice(Math.round(totalRevenue)) : '–'}</strong>
          <span className="muted small">{periodText}</span>
        </div>
        <div>
          <span>Ganancia aprox.</span>
          <strong>{sales ? formatCost(knownProfit) : '–'}</strong>
          <span className="muted small">{noCostUnits ? `${noCostUnits} u. sin costos (no suman)` : 'después de materia y máquina'}</span>
        </div>
      </div>

      <section className="panel">
        <div className="sd-head">
          <h2 className="legend">Por {GROUPS.find((g) => g.key === groupBy)!.label.toLowerCase()}</h2>
          <div className="chips sd-group" role="group" aria-label="Agrupar por">
            {GROUPS.map((g) => (
              <button key={g.key} type="button" className={`chip sm ${groupBy === g.key ? 'active' : ''}`} aria-pressed={groupBy === g.key} onClick={() => setGroupBy(g.key)}>
                {g.label}
              </button>
            ))}
          </div>
        </div>

        {!sales ? (
          <p className="muted small">Cargando…</p>
        ) : rows.length === 0 ? (
          <div className="empty">
            <Icon name="chart" size={32} />
            <p className="muted">{all.length ? 'Ninguna venta coincide con los filtros.' : 'No hay ventas en este período.'}</p>
          </div>
        ) : (
          <div className="sd-table" role="table" aria-label="Detalle de ventas">
            <div className="sd-row sd-row-head" role="row">
              {th('name', GROUPS.find((g) => g.key === groupBy)!.label)}
              {th('units', 'Unidades', 'num')}
              {th('orders', 'Ventas', 'num')}
              {th('revenue', 'Ingresos', 'num')}
              {th('profit', 'Ganancia', 'num')}
              {th('avg', 'Precio prom.', 'num')}
              {th('last', 'Última venta', 'num')}
            </div>
            {rows.map((r, i) => (
              <div key={r.key} className="sd-row" role="row">
                <span role="cell" className="sd-name">
                  <span className="sd-rank muted">{i + 1}</span>
                  {r.color && <span className="fil-dot" style={{ background: r.color }} title={r.color} />}
                  <span className="sd-name-text">
                    <strong>{r.name}</strong>
                    {r.sub && <span className="muted small">{r.sub}</span>}
                  </span>
                </span>
                <span role="cell" className="num sd-units">
                  <strong>{r.units}</strong> <span className="muted small">u.</span>
                  <span className="sd-bar" aria-hidden="true"><span style={{ width: `${(r.units / maxUnits) * 100}%` }} /></span>
                </span>
                <span role="cell" className="num" data-label="Ventas">{r.orders.size}</span>
                <span role="cell" className="num" data-label="Ingresos">{formatPrice(Math.round(r.revenue))}</span>
                <span role="cell" className="num" data-label="Ganancia">
                  {r.profit === null ? <span className="muted small">Sin costos</span> : (
                    <span className={r.profit < 0 ? 'is-loss' : ''}>{formatCost(r.profit)}{r.withoutCost > 0 && <span className="muted small"> *</span>}</span>
                  )}
                </span>
                <span role="cell" className="num" data-label="Precio prom.">{formatPrice(Math.round(r.revenue / r.units))}</span>
                <span role="cell" className="num muted small" data-label="Última">{dateFmt.format(new Date(r.last))}</span>
              </div>
            ))}
            <div className="sd-row sd-row-total" role="row">
              <span role="cell"><strong>Total</strong></span>
              <span role="cell" className="num"><strong>{totalUnits}</strong> <span className="muted small">u.</span></span>
              <span role="cell" className="num" data-label="Ventas">{totalOrders}</span>
              <span role="cell" className="num" data-label="Ingresos"><strong>{formatPrice(Math.round(totalRevenue))}</strong></span>
              <span role="cell" className="num" data-label="Ganancia">{formatCost(knownProfit)}</span>
              <span role="cell" className="num" data-label="Precio prom.">{totalUnits ? formatPrice(Math.round(totalRevenue / totalUnits)) : '–'}</span>
              <span role="cell" />
            </div>
          </div>
        )}
        {rows.some((r) => r.withoutCost > 0 && r.profit !== null) && (
          <p className="muted small">* Algunas unidades no tenían costos cargados: su ganancia no se suma.</p>
        )}
        <p className="muted small">"Ventas" cuenta cada cobro una vez, aunque lleve varios productos. Incluye ventas ya cerradas en la cuadratura.</p>
      </section>
    </>
  )
}
