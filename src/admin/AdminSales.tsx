import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice, type Product } from '../data/catalog'
import { adminApi } from '../api/products'
import { paymentLabel, salesApi, type Sale, type SaleSeller } from '../api/sales'
import { useProducts } from '../context/ProductsContext'
import { formatCost } from '../utils/pricing'
import {
  PENDING_ONLY,
  PERIODS,
  buckets,
  byChannel,
  groupRevenue,
  periodRange,
  customRange,
  toInputDate,
  saleCost,
  saleCostParts,
  saleProfit,
  saleRevenue,
  topProducts,
  totals,
  type PeriodKey,
  type SaleOrder,
  groupOrders,
} from '../utils/salesStats'
import Icon from '../components/Icon'
import SalesDayDialog from './SalesDayDialog'
import { SaleThumb, SaleThumbStack } from './SaleThumbs'

const dateFmt = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit' })
const compact = (n: number) =>
  n >= 1_000_000 ? `$${(n / 1_000_000).toFixed(1).replace('.0', '')} M` : n >= 1000 ? `$${Math.round(n / 1000)} mil` : formatPrice(n)

export default function AdminSales() {
  // 'custom' = rango elegido con el calendario (desde / hasta, ambos días incluidos)
  const [period, setPeriod] = useState<PeriodKey | 'custom'>('week')
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [error, setError] = useState('')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const { reload: reloadStore } = useProducts()
  const [sellers, setSellers] = useState<SaleSeller[]>([])
  const [sellerFilter, setSellerFilter] = useState('') // '' = todos

  const [selectedBar, setSelectedBar] = useState<string | null>(null) // barra del gráfico con su detalle abierto
  // Productos (también los ocultos) para mostrar la foto de lo vendido; si falla, se ve un ícono
  const [products, setProducts] = useState<Map<string, Product>>(new Map())
  const findProduct = useCallback((id?: string) => (id ? products.get(id) : undefined), [products])

  useEffect(() => {
    adminApi.list().then((l) => setProducts(new Map(l.map((p) => [p.id, p])))).catch(() => {})
    salesApi.sellers().then(setSellers).catch(() => {})
  }, [])

  const range = useMemo(
    () => (period === 'custom' ? customRange(customFrom, customTo) : periodRange(period)),
    [period, customFrom, customTo],
  )

  // Al abrir el rango personalizado parte con las fechas del período que se estaba viendo
  const openCustom = () => {
    if (period === 'custom') return
    const today = new Date()
    setCustomFrom(toInputDate(range.from ?? new Date(today.getFullYear(), today.getMonth(), 1)))
    setCustomTo(toInputDate(range.to && range.to <= today ? new Date(range.to.getTime() - 1) : today))
    setPeriod('custom')
  }

  useEffect(() => {
    let cancelled = false
    salesApi
      .list(range.from, range.to)
      .then((list) => !cancelled && (setSales(list), setError('')))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : 'No se pudieron cargar las ventas.'))
    return () => {
      cancelled = true
    }
  }, [range])

  const pendingOnly = period !== 'custom' && !!PENDING_ONLY[period]
  // En la semana en curso las ventas ya cuadradas no cuentan: al cerrar la semana todo vuelve a 0.
  const periodList = useMemo(() => (sales ?? []).filter((s) => !pendingOnly || !s.closingId), [sales, pendingOnly])
  const closedCount = (sales?.length ?? 0) - periodList.length
  // Filtro por vendedor ('-' = ventas antiguas sin vendedor)
  const list = useMemo(
    () =>
      !sellerFilter
        ? periodList
        : periodList.filter((s) => (sellerFilter === '-' ? !s.soldBy : s.soldBy?.toLowerCase() === sellerFilter.toLowerCase())),
    [periodList, sellerFilter],
  )
  const payments = groupRevenue(list, (s) => paymentLabel(s.paymentMethod))
  const bySeller = groupRevenue(list, (s) => s.soldByName ?? 'Sin vendedor')
  const t = totals(list)
  const chart = buckets(list, range.from, range.to)
  const maxRevenue = Math.max(1, ...chart.items.map((b) => b.revenue))
  const top = topProducts(list)
  const maxTop = Math.max(1, ...top.map((p) => p.revenue))
  const channels = byChannel(list)
  const labelEvery = Math.max(1, Math.ceil(chart.items.length / 10))

  const orders = useMemo(() => groupOrders(list), [list])
  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const runDelete = async (key: string, action: () => Promise<void>, removed: (x: Sale) => boolean, restock: boolean) => {
    setBusyKey(key)
    try {
      await action()
      setSales((prev) => (prev ?? []).filter((x) => !removed(x)))
      if (restock) reloadStore()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo anular la venta.')
    } finally {
      setBusyKey(null)
    }
  }

  /** Anula la venta completa (todos sus productos) y devuelve el stock. */
  const onDeleteOrder = (o: SaleOrder) => {
    const restock = o.lines.some((l) => l.stockDiscounted)
    const detail = o.lines.map((l) => `• ${l.quantity} × ${l.productName}`).join('\n')
    const msg = o.lines.length > 1
      ? `¿Anular la venta completa por ${formatPrice(o.revenue)}?\n\n${detail}${restock ? `\n\nSe devolverán ${o.units} unidades al stock.` : ''}`
      : `¿Anular la venta de ${o.first.quantity} × "${o.first.productName}"?${restock ? ` Se devolverán ${o.first.quantity} unidades al stock.` : ''}`
    if (!confirm(msg)) return
    const ids = new Set(o.lines.map((l) => l.id))
    const orderId = o.orderId
    runDelete(o.key, () => (orderId ? salesApi.removeOrder(orderId) : salesApi.remove(o.first.id)), (x) => ids.has(x.id), restock)
  }

  /** Quita un solo producto de una venta con varios (por ejemplo, si el cliente devolvió uno). */
  const onDeleteLine = (l: Sale) => {
    if (!confirm(`¿Quitar ${l.quantity} × "${l.productName}" de esta venta?${l.stockDiscounted ? ` Se devolverán ${l.quantity} unidades al stock.` : ''}`)) return
    runDelete(`linea-${l.id}`, () => salesApi.remove(l.id), (x) => x.id === l.id, l.stockDiscounted)
  }

  const onExport = () => {
    const head = ['Fecha', 'Hora', 'Venta', 'Producto', 'Color', 'Cantidad', 'Precio unitario', 'Total', 'Materia prima unitaria', 'Filamento', 'Accesorios', 'Materia prima total', '% máquina', 'Ganancia', 'Canal', 'Método de pago', 'Vendedor', 'Cliente', 'Nota']
    const rows = list.map((s) => {
      const profit = saleProfit(s)
      const parts = saleCostParts(s)
      const cost = saleCost(s)
      return [
        new Date(s.soldAt).toLocaleDateString('es-CL'),
        timeFmt.format(new Date(s.soldAt)),
        s.orderId ? s.orderId.slice(0, 8) : `#${s.id}`,
        s.productName,
        s.color ?? '',
        s.quantity,
        s.unitPrice,
        saleRevenue(s),
        s.unitCost === undefined ? '' : Math.round(s.unitCost),
        parts ? Math.round(parts.filament) : '',
        parts ? Math.round(parts.accessories) : '',
        cost === null ? '' : Math.round(cost),
        s.reservePercent,
        profit === null ? '' : Math.round(profit),
        s.channel ?? '',
        s.paymentMethod ? paymentLabel(s.paymentMethod) : '',
        s.soldByName ?? '',
        s.customer ?? '',
        s.note ?? '',
      ]
    })
    const csv = [head, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }))
    a.download = period === 'custom'
      ? `ventas-${customFrom || 'inicio'}-al-${customTo || 'hoy'}.csv`
      : `ventas-${period}-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <>
      <div className="admin-title">
        <div>
          <h1>Ventas</h1>
          <p className="muted">Cuánto vendes y ganas, y el historial de ventas.</p>
        </div>
        <div className="sales-title-actions">
          <Link to="/admin/ventas/detalle" className="btn btn-ghost">
            <Icon name="receipt" size={18} /> Detalle por producto
          </Link>
          <Link to="/admin/ventas/nueva" className="btn btn-primary">
            <Icon name="plus" size={18} /> Nueva venta
          </Link>
        </div>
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
        {sellers.length > 1 && (
          <select className="sales-seller-filter" value={sellerFilter} onChange={(e) => setSellerFilter(e.target.value)} aria-label="Filtrar por vendedor">
            <option value="">Todos los vendedores</option>
            {sellers.map((s) => <option key={s.username} value={s.username}>{s.name}</option>)}
            <option value="-">Sin vendedor (ventas antiguas)</option>
          </select>
        )}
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
          <span className="muted small">
            {range.from && range.to
              ? `${Math.round((range.to.getTime() - range.from.getTime()) / 86400000)} días · ambos días incluidos`
              : !customFrom && !customTo
                ? 'Sin fechas: se muestran todas las ventas'
                : customFrom ? 'Desde esa fecha en adelante' : 'Hasta esa fecha'}
          </span>
        </div>
      )}

      {sales && pendingOnly && (
        <p className="muted small">
          {dateFmt.format(range.from!)} al {dateFmt.format(new Date(range.to!.getTime() - 1))} · solo ventas aún sin cuadrar.
          {closedCount > 0 && ` ${closedCount} ${closedCount === 1 ? 'venta de esta semana ya se cerró' : 'ventas de esta semana ya se cerraron'} en la cuadratura.`}
        </p>
      )}

      <div className="admin-stats sales-stats">
        <div>
          <span>Ingresos</span>
          <strong>{sales ? formatPrice(t.revenue) : '–'}</strong>
          <span className="muted small">{t.count} {t.count === 1 ? 'venta' : 'ventas'} · ticket prom. {formatPrice(Math.round(t.avgTicket))}</span>
        </div>
        <div>
          <span>Materia prima</span>
          <strong>{sales ? formatCost(Math.round(t.cost)) : '–'}</strong>
          <span className="muted small">
            {t.cost > 0
              ? [
                  t.filament || t.accessories ? `filamento ${formatCost(Math.round(t.filament))} · accesorios ${formatCost(Math.round(t.accessories))}` : '',
                  t.legacyCost ? `ventas antiguas ${formatCost(Math.round(t.legacyCost))} (incluían luz)` : '',
                ].filter(Boolean).join(' · ')
              : 'filamento y accesorios'}
          </span>
        </div>
        <div>
          <span>Ganancia</span>
          <strong className={t.profit < 0 ? 'is-loss' : ''}>{sales ? formatCost(Math.round(t.profit)) : '–'}</strong>
          <span className="muted small">
            {t.withoutCost ? `${t.withoutCost} ${t.withoutCost === 1 ? 'producto vendido' : 'productos vendidos'} sin costos (no suman)` : t.revenue ? `margen ${Math.round((t.profit / t.revenue) * 100)}%` : 'después de costos y máquina'}
          </span>
        </div>
        <div>
          <span>Para la máquina</span>
          <strong>{sales ? formatCost(Math.round(t.reserve)) : '–'}</strong>
          <span className="muted small">apartado de cada venta</span>
        </div>
        <div>
          <span>Unidades vendidas</span>
          <strong>{sales ? t.units : '–'}</strong>
          <span className="muted small">{top[0] ? `más vendido: ${top[0].name}` : 'sin ventas aún'}</span>
        </div>
      </div>

      {sales && list.length > 0 && (
        <div className="sales-grid">
          <section className="panel sales-chart-panel">
            <div className="sales-top-head">
              <h2 className="legend">Ingresos por {chart.unit === 'day' ? 'día' : 'mes'}</h2>
              <span className="muted small">Toca una barra para ver sus ventas</span>
            </div>
            <div className="sales-chart" role="group" aria-label={`Gráfico de ingresos por ${chart.unit === 'day' ? 'día' : 'mes'}`}>
              <span className="sales-chart-max">{compact(maxRevenue)}</span>
              <div className="sales-chart-bars">
                {chart.items.map((b, i) => (
                  <button
                    key={b.key}
                    type="button"
                    className="sales-chart-col"
                    disabled={b.units === 0}
                    onClick={() => setSelectedBar(b.key)}
                    aria-label={`${b.label}: ${formatPrice(b.revenue)}, ${b.units} unidades. Ver detalle`}
                  >
                    <span className="sales-chart-tip">
                      <strong>{formatPrice(b.revenue)}</strong>
                      {b.label} · {b.units} u.
                    </span>
                    <span className="sales-chart-bar" style={{ height: `${(b.revenue / maxRevenue) * 100}%` }} />
                    <span className="sales-chart-label">{i % labelEvery === 0 ? b.label : ''}</span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="sales-top-head">
              <h2 className="legend">Más vendidos</h2>
              <Link to="/admin/ventas/detalle" className="small">Ver detalle por producto →</Link>
            </div>
            <ul className="dash-bars sales-top">
              {top.map((p) => (
                <li key={p.key} title={`${p.units} u. · ${formatPrice(p.revenue)}${p.profit !== null ? ` · ganancia ${formatCost(Math.round(p.profit))}` : ''}`}>
                  <SaleThumb sale={p.sale} find={findProduct} size="sm" />
                  <span className="dash-bar-label">{p.name}</span>
                  <span className="dash-bar-track">
                    <span className="dash-bar-fill" style={{ width: `${(p.revenue / maxTop) * 100}%` }} />
                  </span>
                  <strong>{compact(p.revenue)}</strong>
                </li>
              ))}
            </ul>
            <h2 className="legend sales-sub">Por método de pago</h2>
            <ul className="dash-list">
              {payments.map((p) => (
                <li key={p.key}>
                  <span>{p.key} <span className="muted small">({p.count})</span></span>
                  <strong>{formatPrice(p.revenue)}</strong>
                </li>
              ))}
            </ul>
            {!sellerFilter && bySeller.length > 1 && (
              <>
                <h2 className="legend sales-sub">Por vendedor</h2>
                <ul className="dash-list">
                  {bySeller.map((p) => (
                    <li key={p.key}>
                      <span>{p.key} <span className="muted small">({p.count})</span></span>
                      <strong>{formatPrice(p.revenue)}</strong>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {channels.length > 0 && (
              <>
                <h2 className="legend sales-sub">Por canal</h2>
                <ul className="dash-list">
                  {channels.map((c) => (
                    <li key={c.channel}>
                      <span>{c.channel} <span className="muted small">({c.count})</span></span>
                      <strong>{formatPrice(c.revenue)}</strong>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      )}

      <section className="panel sales-history">
        <div className="sale-form-head">
          <h2 className="legend">Historial</h2>
          {list.length > 0 && (
            <button className="btn btn-ghost btn-sm" onClick={onExport} title="Descargar las ventas del período en Excel (CSV)">
              <Icon name="download" size={16} /> Exportar
            </button>
          )}
        </div>
        {!sales ? (
          <p className="muted small">Cargando ventas…</p>
        ) : list.length === 0 ? (
          <div className="empty">
            <Icon name="receipt" size={36} />
            <p className="muted">{pendingOnly ? (closedCount > 0 ? 'Semana cerrada: aún no hay ventas nuevas.' : 'Aún no hay ventas esta semana.') : 'No hay ventas en este período.'}</p>
          </div>
        ) : (
          <div className="sales-table" role="table" aria-label="Historial de ventas">
            <div className="sales-row sales-row-head" role="row">
              <span role="columnheader">Fecha</span>
              <span role="columnheader">Producto</span>
              <span role="columnheader" className="right">Total</span>
              <span role="columnheader" className="right">Materia prima</span>
              <span role="columnheader" className="right">Ganancia</span>
              <span role="columnheader">Canal · pago</span>
              <span role="columnheader" />
            </div>
            {orders.map((o) => {
              const s = o.first
              const multi = o.lines.length > 1
              const open = multi && expanded.has(o.key)
              const when = new Date(s.soldAt)
              return (
                <div key={o.key} className={`sales-order ${open ? 'is-open' : ''}`}>
                  <div className="sales-row" role="row">
                    <span role="cell" className="small sales-when">
                      {dateFmt.format(when)}
                      <span className="muted sales-meta">{timeFmt.format(when)}</span>
                    </span>
                    <span role="cell" className="sales-product">
                      {multi ? (
                        <button type="button" className="sales-toggle" onClick={() => toggle(o.key)} aria-expanded={open}>
                          <Icon name={open ? 'minus' : 'plus'} size={14} />
                          <SaleThumbStack lines={o.lines} find={findProduct} />
                          <span>
                            <strong>{o.lines.length} productos · {o.units} u.</strong>
                            <span className="muted small sales-meta sales-names">
                              {o.lines.map((l) => `${l.quantity} × ${l.productName}`).join(', ')}
                            </span>
                          </span>
                        </button>
                      ) : (
                        <>
                          <SaleThumb sale={s} find={findProduct} />
                          {s.color && <span className="swatch sm" style={{ background: s.color }} />}
                          <span>
                            <strong>{s.quantity} × </strong>
                            {s.productId ? <Link to={`/admin/productos/${s.productId}/editar`}>{s.productName}</Link> : s.productName}
                          </span>
                        </>
                      )}
                    </span>
                    <span role="cell" className="right">
                      <strong>{formatPrice(o.revenue)}</strong>
                      {!multi && s.quantity > 1 && <span className="muted small sales-meta">{formatPrice(s.unitPrice)} c/u</span>}
                    </span>
                    <span role="cell" className="right">
                      {o.cost === null ? <span className="muted small">—</span> : <>−{formatCost(Math.round(o.cost))}</>}
                    </span>
                    <span role="cell" className={`right ${o.profit !== null && o.profit < 0 ? 'is-loss' : ''}`}>
                      {o.profit === null ? <span className="muted small">Sin costos</span> : formatCost(Math.round(o.profit))}
                      {o.profit !== null && o.withoutCost > 0 && (
                        <span className="muted small sales-meta" title="Algunos productos no tienen costos y no suman ganancia">
                          {o.withoutCost} sin costos
                        </span>
                      )}
                    </span>
                    <span role="cell" className="small">
                      {s.channel ?? '—'}
                      {s.paymentMethod && <span className="muted small sales-meta">{paymentLabel(s.paymentMethod)}</span>}
                    </span>
                    <span role="cell" className="right">
                      {o.closed ? (
                        <span className="tag tag-muted" title="Ya está en una cuadratura: para anularla, anula primero esa cuadratura">
                          Cerrada
                        </span>
                      ) : (
                        <button
                          className="icon-btn danger"
                          disabled={busyKey === o.key}
                          onClick={() => onDeleteOrder(o)}
                          title={multi ? 'Anular la venta completa' : 'Anular venta'}
                          aria-label={multi ? 'Anular la venta completa' : 'Anular venta'}
                        >
                          <Icon name="trash" size={17} />
                        </button>
                      )}
                    </span>
                    {(s.soldByName || s.customer || s.note) && (
                      <span className="muted small sales-extra">
                        {[s.soldByName && `Vendió ${s.soldByName}`, s.customer, s.note].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </div>

                  {open && (
                    <ul className="sales-lines" aria-label="Productos de la venta">
                      {o.lines.map((l) => {
                        const cost = saleCost(l)
                        const profit = saleProfit(l)
                        return (
                          <li key={l.id} className="sales-line">
                            <span className="sales-product">
                              <SaleThumb sale={l} find={findProduct} />
                              {l.color && <span className="swatch sm" style={{ background: l.color }} />}
                              <span>
                                <strong>{l.quantity} × </strong>
                                {l.productId ? <Link to={`/admin/productos/${l.productId}/editar`}>{l.productName}</Link> : l.productName}
                                {l.quantity > 1 && <span className="muted small"> · {formatPrice(l.unitPrice)} c/u</span>}
                              </span>
                            </span>
                            <span className="right">{formatPrice(saleRevenue(l))}</span>
                            <span className="right muted small">{cost === null ? '—' : `−${formatCost(Math.round(cost))}`}</span>
                            <span className={`right small ${profit !== null && profit < 0 ? 'is-loss' : ''}`}>
                              {profit === null ? <span className="muted">Sin costos</span> : formatCost(Math.round(profit))}
                            </span>
                            <span className="right">
                              {!l.closingId && (
                                <button
                                  className="icon-btn danger sm"
                                  disabled={busyKey === `linea-${l.id}`}
                                  onClick={() => onDeleteLine(l)}
                                  title="Quitar solo este producto de la venta"
                                  aria-label={`Quitar ${l.productName} de la venta`}
                                >
                                  <Icon name="close" size={15} />
                                </button>
                              )}
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </section>

      {selectedBar && (
        <SalesDayDialog
          selected={selectedBar}
          unit={chart.unit}
          items={chart.items}
          sales={list}
          find={findProduct}
          onSelect={setSelectedBar}
          onClose={() => setSelectedBar(null)}
        />
      )}
    </>
  )
}
