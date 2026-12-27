import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatPrice } from '../data/catalog'
import { PAYMENT_METHODS, paymentLabel, salesApi, type Sale } from '../api/sales'
import { useAuth } from '../context/AuthContext'
import { useProducts } from '../context/ProductsContext'
import Icon from '../components/Icon'
import { countOrders, groupOrders } from '../utils/salesStats'
import { SaleThumbStack } from './SaleThumbs'

const dateTimeFmt = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

type Period = 'today' | 'week' | 'month'
const PERIODS: { key: Period; label: string }[] = [
  { key: 'today', label: 'Hoy' },
  { key: 'week', label: 'Esta semana' },
  { key: 'month', label: 'Este mes' },
]

/** Desde el inicio del día / semana (lunes) / mes, hasta ahora. */
function startOf(period: Period) {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  if (period === 'week') d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  if (period === 'month') d.setDate(1)
  return d
}

const revenue = (s: Sale) => s.quantity * s.unitPrice

// Ventas del vendedor: registra ventas a precio de catálogo o mayor y ve solo las suyas (sin costos ni ganancias)
export default function SellerSales() {
  const { session } = useAuth()
  const { getProduct } = useProducts()
  const [period, setPeriod] = useState<Period>('today')
  const [sales, setSales] = useState<Sale[] | null>(null)
  const [error, setError] = useState('')

  const from = useMemo(() => startOf(period), [period])

  useEffect(() => {
    let cancelled = false
    setSales(null)
    salesApi
      .list(from)
      .then((list) => !cancelled && (setSales(list), setError('')))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : 'No se pudieron cargar tus ventas.'))
    return () => {
      cancelled = true
    }
  }, [from])

  const list = sales ?? []
  const total = list.reduce((sum, s) => sum + revenue(s), 0)
  const units = list.reduce((sum, s) => sum + s.quantity, 0)
  const orders = useMemo(() => groupOrders(list), [list])
  const count = orders.length

  return (
    <>
      <div className="admin-title">
        <div>
          <h1>Mis ventas</h1>
          <p className="muted">Hola, {session?.name}. Aquí ves tus ventas y lo que juntaste con cada método de pago.</p>
        </div>
        <Link to="/admin/ventas/nueva" className="btn btn-primary">
          <Icon name="plus" size={18} /> Nueva venta
        </Link>
      </div>

      {error && <div className="alert">{error}</div>}

      <div className="chips sales-periods" role="group" aria-label="Período">
        {PERIODS.map((p) => (
          <button key={p.key} className={`chip sm ${p.key === period ? 'active' : ''}`} aria-pressed={p.key === period} onClick={() => setPeriod(p.key)}>
            {p.label}
          </button>
        ))}
      </div>

      <div className="admin-stats seller-stats">
        <div>
          <span>Vendido</span>
          <strong>{sales ? formatPrice(total) : '–'}</strong>
          <span className="muted small">{count} {count === 1 ? 'venta' : 'ventas'}</span>
        </div>
        <div>
          <span>Unidades</span>
          <strong>{sales ? units : '–'}</strong>
          <span className="muted small">{PERIODS.find((p) => p.key === period)?.label.toLowerCase()}</span>
        </div>
      </div>

      {/* Cuánto juntó con cada método de pago (para rendir la caja) */}
      {sales && list.length > 0 && (
        <div className="admin-stats seller-stats seller-payments">
          {PAYMENT_METHODS.map((m) => {
            const of = list.filter((s) => s.paymentMethod === m.key)
            return (
              <div key={m.key}>
                <span>{m.label}</span>
                <strong>{formatPrice(of.reduce((sum, s) => sum + revenue(s), 0))}</strong>
                <span className="muted small">{countOrders(of)} {countOrders(of) === 1 ? 'venta' : 'ventas'}</span>
              </div>
            )
          })}
        </div>
      )}

      <section className="panel sales-history">
        <h2 className="legend">Historial</h2>
        {!sales ? (
          <p className="muted small">Cargando ventas…</p>
        ) : list.length === 0 ? (
          <div className="empty">
            <Icon name="receipt" size={36} />
            <p className="muted">Aún no registras ventas en este período.</p>
          </div>
        ) : (
          <ul className="dash-list seller-sales">
            {orders.map(({ key, first: s, lines, revenue: total }) => (
              <li key={key}>
                <SaleThumbStack lines={lines} find={getProduct} max={2} />
                <span className="seller-sale-text">
                  {lines.length === 1 ? (
                    <>
                      {s.color && <span className="swatch sm" style={{ background: s.color }} />} <strong>{s.quantity} ×</strong> {s.productName}
                    </>
                  ) : (
                    <>
                      <strong>{lines.length} productos:</strong> {lines.map((l) => `${l.quantity} × ${l.productName}`).join(', ')}
                    </>
                  )}
                  <span className="muted small sales-meta">
                    {[
                      dateTimeFmt.format(new Date(s.soldAt)),
                      s.paymentMethod && paymentLabel(s.paymentMethod),
                      s.channel,
                      s.customer,
                      s.note,
                    ].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <strong>{formatPrice(total)}</strong>
              </li>
            ))}
          </ul>
        )}
        <p className="muted small">Si te equivocaste en una venta, avísale al administrador para que la anule.</p>
      </section>
    </>
  )
}
