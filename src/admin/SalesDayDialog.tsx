import { useEffect, useMemo, useRef } from 'react'
import { paymentLabel, type Sale } from '../api/sales'
import { formatPrice } from '../data/catalog'
import { formatCost } from '../utils/pricing'
import { bucketKey, groupOrders, groupRevenue, saleRevenue, totals, type Bucket } from '../utils/salesStats'
import Icon from '../components/Icon'
import { SaleThumb, type FindProduct } from './SaleThumbs'

const dayFmt = new Intl.DateTimeFormat('es-CL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const monthFmt = new Intl.DateTimeFormat('es-CL', { month: 'long', year: 'numeric' })
const shortFmt = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short' })
const timeFmt = new Intl.DateTimeFormat('es-CL', { hour: '2-digit', minute: '2-digit' })

type Props = {
  selected: string // clave de la barra elegida: "AAAA-MM-DD" o "AAAA-MM"
  unit: 'day' | 'month'
  items: Bucket[]
  sales: Sale[] // las mismas del gráfico (período y vendedor ya filtrados)
  find: FindProduct
  onSelect: (key: string) => void
  onClose: () => void
}

/** Detalle de una barra del gráfico de ingresos: qué se vendió ese día (o mes), con fotos. */
export default function SalesDayDialog({ selected, unit, items, sales, find, onSelect, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
    }
  }, [])

  useEffect(() => {
    bodyRef.current?.scrollTo(0, 0)
  }, [selected])

  const daySales = useMemo(() => sales.filter((s) => bucketKey(new Date(s.soldAt), unit) === selected), [sales, unit, selected])
  const orders = useMemo(() => groupOrders(daySales), [daySales])
  const products = useMemo(() => {
    const map = new Map<string, { sale: Sale; units: number; revenue: number }>()
    for (const s of daySales) {
      const key = s.productId ?? s.productName
      const p = map.get(key) ?? { sale: s, units: 0, revenue: 0 }
      p.units += s.quantity
      p.revenue += saleRevenue(s)
      map.set(key, p)
    }
    return [...map.values()].sort((a, b) => b.units - a.units || b.revenue - a.revenue)
  }, [daySales])
  const t = totals(daySales)
  const payments = groupRevenue(daySales, (s) => paymentLabel(s.paymentMethod))

  // Las flechas saltan los días sin ventas
  const index = items.findIndex((b) => b.key === selected)
  const prev = items.slice(0, Math.max(0, index)).reverse().find((b) => b.units > 0)
  const next = items.slice(index + 1).find((b) => b.units > 0)

  const [y, m, d] = selected.split('-').map(Number)
  const title = unit === 'day' ? dayFmt.format(new Date(y, m - 1, d)) : monthFmt.format(new Date(y, m - 1, 1))
  const word = unit === 'day' ? 'día' : 'mes'

  return (
    <dialog
      ref={ref}
      className="day-dialog"
      aria-labelledby="day-dialog-title"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && ref.current?.close()}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' && prev) onSelect(prev.key)
        if (e.key === 'ArrowRight' && next) onSelect(next.key)
      }}
    >
      <div className="day-dialog-inner">
        <header className="day-head">
          <button type="button" className="icon-btn" disabled={!prev} onClick={() => prev && onSelect(prev.key)} aria-label={`Ver ${word} anterior con ventas`} title={prev?.label}>
            <Icon name="back" size={18} />
          </button>
          <h2 id="day-dialog-title" aria-live="polite">{title}</h2>
          <button type="button" className="icon-btn day-next" disabled={!next} onClick={() => next && onSelect(next.key)} aria-label={`Ver ${word} siguiente con ventas`} title={next?.label}>
            <Icon name="back" size={18} />
          </button>
          <button type="button" className="icon-btn day-close" onClick={() => ref.current?.close()} aria-label="Cerrar">
            <Icon name="close" size={18} />
          </button>
        </header>

        <div className="day-body" ref={bodyRef}>
          <dl className="day-stats">
            <div><dt>Ingresos</dt><dd>{formatPrice(t.revenue)}</dd></div>
            <div>
              <dt>Ganancia</dt>
              <dd className={t.profit < 0 ? 'is-loss' : ''}>{t.withoutCost === daySales.length ? '—' : formatCost(Math.round(t.profit))}</dd>
            </div>
            <div><dt>Ventas</dt><dd>{t.count}</dd></div>
            <div><dt>Unidades</dt><dd>{t.units}</dd></div>
          </dl>
          <p className="muted small day-payments">
            {payments.map((p) => `${p.key} ${formatPrice(p.revenue)}`).join(' · ')}
            {t.withoutCost > 0 && t.withoutCost < daySales.length && ' · la ganancia no incluye productos sin costos'}
          </p>

          <h3>Productos vendidos</h3>
          <ul className="day-products">
            {products.map((p) => (
              <li key={p.sale.id}>
                <span className="day-product-photo">
                  <SaleThumb sale={p.sale} find={find} size="lg" />
                  <span className="day-qty">{p.units} u.</span>
                </span>
                <span className="day-product-name">{p.sale.productName}</span>
                <span className="muted small">{formatPrice(p.revenue)}</span>
              </li>
            ))}
          </ul>

          <h3>Venta por venta</h3>
          <ul className="day-orders">
            {orders.map((o) => {
              const when = new Date(o.first.soldAt)
              return (
                <li key={o.key}>
                  <div className="day-order-head">
                    <span>
                      <strong>{unit === 'month' && `${shortFmt.format(when)}, `}{timeFmt.format(when)}</strong>
                      <span className="muted small">
                        {[o.first.soldByName, o.first.channel, o.first.paymentMethod && paymentLabel(o.first.paymentMethod)].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <strong>{formatPrice(o.revenue)}</strong>
                  </div>
                  <ul className="day-lines">
                    {o.lines.map((l) => (
                      <li key={l.id}>
                        <SaleThumb sale={l} find={find} />
                        <span className="day-line-name">
                          <span><strong>{l.quantity} ×</strong> {l.productName}</span>
                          {l.color && <span className="swatch sm" style={{ background: l.color }} />}
                        </span>
                        {o.lines.length > 1 && <span className="small">{formatPrice(saleRevenue(l))}</span>}
                      </li>
                    ))}
                  </ul>
                  {(o.first.customer || o.first.note) && (
                    <p className="muted small">{[o.first.customer, o.first.note].filter(Boolean).join(' · ')}</p>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </dialog>
  )
}
