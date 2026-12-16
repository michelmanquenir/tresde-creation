import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { formatPrice, type Product } from '../data/catalog'
import { CHANNELS, PAYMENT_METHODS, salesApi, type PaymentMethod, type Sale, type SaleSeller } from '../api/sales'
import { ApiError } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { computeCost, type CostSettings } from '../utils/pricing'
import Icon from '../components/Icon'
import ProductImage from '../components/ProductImage'
import SaleProductPicker from './SaleProductPicker'

type Props = {
  products: Product[]
  settings: CostSettings | null
  /** Para elegir quién hizo la venta (admin y trabajadores). Vacío: queda quien la registra. */
  sellers?: SaleSeller[]
  /** Vendedor: puede subir el precio (no bajarlo), fecha de hoy y sin costos ni ganancia. */
  seller?: boolean
  initialProductId?: string
  /** Recibe una venta por cada producto del ticket. */
  onSaved: (sales: Sale[]) => void
}

// Una línea del ticket: un producto con su color, cantidad y precio final por unidad
type Line = { productId: string; color: string; quantity: string; unitPrice: string }

// Valores por defecto de cada venta (se pueden cambiar en el ticket): venta presencial en feria, pagada en efectivo,
// por quien tiene la sesión abierta.
const DEFAULT_CHANNEL = 'Feria'
const DEFAULT_PAYMENT: PaymentMethod = 'CASH'

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const nowTime = () => {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/**
 * Fecha y hora de la venta. Si no se tocaron (hoy, hora en blanco) se manda vacío y el servidor usa
 * el momento exacto en que se cobra. Si se eligió otro día sin hora, queda a mediodía.
 */
const toSoldAt = (date: string, time: string): Date | undefined => {
  if ((!date || date === today()) && !time) return undefined
  const [y, m, d] = (date || today()).split('-').map(Number)
  const [hh, mm] = time ? time.split(':').map(Number) : [12, 0]
  return new Date(y, m - 1, d, hh, mm)
}

const shortDate = (value: string) => {
  if (!value || value === today()) return 'Hoy'
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' })
}

const qtyOf = (l: Line) => Math.max(0, Math.floor(Number(l.quantity) || 0))
const priceOf = (l: Line) => Number(l.unitPrice) || 0
const newLine = (p: Product): Line => ({ productId: p.id, color: p.colors[0] ?? '', quantity: '1', unitPrice: String(p.price) })

// Caja: se tocan productos en la grilla, el ticket de la derecha junta todo y se cobra con un botón.
// Lo opcional (canal, fecha, vendedor, cliente, nota) va plegado con valores por defecto.
export default function SaleForm({ products, settings: rawSettings, seller = false, sellers = [], initialProductId, onSaved }: Props) {
  const settings = seller ? null : rawSettings
  const { session } = useAuth()
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const initial = initialProductId ? byId.get(initialProductId) : undefined
  const ticketRef = useRef<HTMLElement>(null)

  const [lines, setLines] = useState<Line[]>(initial && initial.stock ? [newLine(initial)] : [])
  const [soldBy, setSoldBy] = useState(session?.username ?? '')
  const [payment, setPayment] = useState<PaymentMethod | ''>(DEFAULT_PAYMENT)
  const [channel, setChannel] = useState<string>(DEFAULT_CHANNEL)
  const [customer, setCustomer] = useState('')
  const [note, setNote] = useState('')
  const [date, setDate] = useState(today)
  const [time, setTime] = useState('') // vacío = la hora en que se cobra
  const [moreOpen, setMoreOpen] = useState(false)
  const [editingPrice, setEditingPrice] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const inCart = useMemo(() => new Map(lines.map((l) => [l.productId, qtyOf(l)])), [lines])

  const update = (id: string, patch: Partial<Line>) => {
    setLines((prev) => prev.map((l) => (l.productId === id ? { ...l, ...patch } : l)))
    setErrors({})
    setError('')
  }

  const add = (p: Product) => {
    setLines((prev) => {
      const current = prev.find((l) => l.productId === p.id)
      if (!current) return [...prev, newLine(p)]
      const next = Math.min(p.stock ?? 0, qtyOf(current) + 1)
      return prev.map((l) => (l.productId === p.id ? { ...l, quantity: String(next) } : l))
    })
    setErrors({})
    setError('')
  }

  const step = (p: Product, delta: number) => {
    const l = lines.find((x) => x.productId === p.id)
    if (!l) return
    const next = qtyOf(l) + delta
    if (next < 1) return remove(p.id) // restar la última unidad quita el producto
    update(p.id, { quantity: String(Math.min(p.stock ?? 0, next)) })
  }

  const remove = (id: string) => {
    setLines((prev) => prev.filter((l) => l.productId !== id))
    setErrors({})
    setError('')
  }

  const clear = () => {
    if (lines.length > 1 && !confirm('¿Vaciar la venta?')) return
    setLines([])
    setErrors({})
    setError('')
  }


  // Total y ganancia aproximada (solo productos con costos; materia prima + % de la máquina)
  const summary = useMemo(() => {
    let units = 0, total = 0, profit = 0, withCost = 0
    for (const l of lines) {
      const p = byId.get(l.productId)
      if (!p) continue
      const q = qtyOf(l)
      const lineTotal = q * priceOf(l)
      units += q
      total += lineTotal
      const cost = settings ? computeCost(p.cost, p.material, settings) : null
      if (cost && cost.filament + cost.accessories > 0) {
        withCost++
        profit += lineTotal - (cost.filament + cost.accessories) * q - (lineTotal * (settings?.machineReservePercent ?? 0)) / 100
      }
    }
    return { units, total, profit, withCost }
  }, [lines, byId, settings])

  const sellerName = sellers.find((s) => s.username === soldBy)?.name
  const moreSummary = [
    channel,
    !seller && shortDate(date) + (time ? ` ${time}` : ''),
    `vende ${seller ? session?.name : sellerName ?? session?.name}`,
    customer.trim() && customer.trim(),
  ].filter(Boolean).join(' · ')

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!lines.length) errs.items = 'Agrega al menos un producto.'
    lines.forEach((l, i) => {
      const p = byId.get(l.productId)
      if (!p) return
      const q = qtyOf(l)
      const price = priceOf(l)
      if (q < 1) errs[`items[${i}].quantity`] = 'Mínimo 1.'
      else if (q > (p.stock ?? 0)) errs[`items[${i}].quantity`] = `Solo quedan ${p.stock}.`
      if (!(price > 0)) errs[`items[${i}].unitPrice`] = 'El precio debe ser mayor a 0.'
      else if (!Number.isInteger(price)) errs[`items[${i}].unitPrice`] = 'Debe ser un número entero.'
      else if (seller && price < p.price) errs[`items[${i}].unitPrice`] = `No puede ser menor a ${formatPrice(p.price)}.`
    })
    if (!payment) errs.paymentMethod = 'Elige cómo pagó.'
    const soldAt = seller ? undefined : toSoldAt(date, time)
    if (soldAt && soldAt.getTime() > Date.now() + 60_000) errs.soldAt = 'La venta no puede quedar en el futuro.'
    if (errs.soldAt) setMoreOpen(true)
    setErrors(errs)
    setError(Object.keys(errs).some((k) => k.startsWith('items[')) ? 'Revisa los productos marcados.' : '')
    if (Object.keys(errs).length) return

    setSaving(true)
    try {
      const saved = await salesApi.createBatch({
        items: lines.map((l) => ({ productId: l.productId, color: l.color || undefined, quantity: qtyOf(l), unitPrice: priceOf(l) })),
        channel,
        customer: customer.trim() || undefined,
        note: note.trim() || undefined,
        soldAt: soldAt?.toISOString(),
        paymentMethod: payment as PaymentMethod,
        soldBy: seller ? undefined : soldBy || undefined,
      })
      onSaved(saved)
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors)
        if (err.fieldErrors.soldBy) setMoreOpen(true)
        setError(err.message)
      } else setError('No se pudo registrar la venta.')
      setSaving(false)
    }
  }

  const showTicket = () => ticketRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  // Móvil: la barra "Cobrar →" se esconde cuando el ticket ya está a la vista
  const [ticketVisible, setTicketVisible] = useState(false)
  useEffect(() => {
    const el = ticketRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => setTicketVisible(entry.isIntersecting), { threshold: 0.15 })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <form className="pos" onSubmit={onSubmit} noValidate>
      <SaleProductPicker products={products} inCart={inCart} onAdd={add} />

      {/* ── Ticket ── */}
      <aside className="pos-ticket" ref={ticketRef} aria-label="Venta actual">
        <div className="pos-ticket-head">
          <h2>Venta {summary.units > 0 && <span className="muted small">{summary.units} u.</span>}</h2>
          {lines.length > 0 && (
            <button type="button" className="pos-clear" onClick={clear}>Vaciar</button>
          )}
        </div>

        {lines.length === 0 ? (
          <div className="pos-empty">
            <Icon name="cart" size={26} />
            <p className="muted small">Toca un producto para agregarlo.<br />Tócalo otra vez para sumar unidades.</p>
          </div>
        ) : (
          <ul className="pos-lines">
            {lines.map((l, i) => {
              const p = byId.get(l.productId)
              if (!p) return null
              const q = qtyOf(l)
              const price = priceOf(l)
              const changed = price > 0 && price !== p.price
              const qtyError = errors[`items[${i}].quantity`]
              const priceError = errors[`items[${i}].unitPrice`]
              const editing = editingPrice === p.id || !!priceError
              return (
                <li key={p.id} className={`pos-line ${qtyError || priceError ? 'has-error' : ''}`}>
                  <span className="pos-line-thumb"><ProductImage product={p} /></span>
                  <div className="pos-line-main">
                    <strong className="pos-line-name" title={p.name}>{p.name}</strong>
                    {editing ? (
                      <label className="pos-price-edit">
                        <span className="sr-only">Precio por unidad de {p.name}</span>
                        $
                        <input
                          type="number"
                          min={0}
                          step={10}
                          inputMode="numeric"
                          autoFocus
                          value={l.unitPrice}
                          onChange={(e) => update(p.id, { unitPrice: e.target.value })}
                          onBlur={() => setEditingPrice(null)}
                          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), setEditingPrice(null))}
                        />
                        c/u
                      </label>
                    ) : (
                      <button
                        type="button"
                        className={`pos-price ${changed ? 'is-changed' : ''}`}
                        onClick={() => setEditingPrice(p.id)}
                        title={seller ? 'Subir el precio' : 'Cambiar el precio'}
                      >
                        {formatPrice(price)} c/u <Icon name="edit" size={12} />
                      </button>
                    )}
                    {changed && !priceError && (
                      <button type="button" className="price-reset small" onClick={() => update(p.id, { unitPrice: String(p.price) })}>
                        catálogo {formatPrice(p.price)}
                      </button>
                    )}
                    {p.colors.length > 1 && (
                      <div className="swatches pos-colors" role="radiogroup" aria-label={`Color de ${p.name}`}>
                        {p.colors.map((c) => (
                          <button
                            key={c}
                            type="button"
                            role="radio"
                            className={`swatch sm ${c === l.color ? 'selected' : ''}`}
                            style={{ background: c }}
                            onClick={() => update(p.id, { color: c })}
                            aria-label={`Color ${c}`}
                            aria-checked={c === l.color}
                          />
                        ))}
                      </div>
                    )}
                    {qtyError && <span className="field-error">{qtyError}</span>}
                    {priceError && <span className="field-error">{priceError}</span>}
                  </div>
                  <div className="pos-line-side">
                    <span className="qty pos-qty">
                      <button type="button" onClick={() => step(p, -1)} aria-label={q <= 1 ? `Quitar ${p.name}` : `Restar una unidad de ${p.name}`}>
                        <Icon name={q <= 1 ? 'trash' : 'minus'} size={14} />
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={p.stock}
                        step={1}
                        inputMode="numeric"
                        value={l.quantity}
                        onChange={(e) => update(p.id, { quantity: e.target.value })}
                        onBlur={() => q < 1 && update(p.id, { quantity: '1' })}
                        aria-label={`Cantidad de ${p.name}`}
                      />
                      <button type="button" onClick={() => step(p, 1)} disabled={q >= (p.stock ?? 0)} aria-label={`Sumar una unidad de ${p.name}`}>
                        <Icon name="plus" size={14} />
                      </button>
                    </span>
                    <strong className="pos-line-total">{formatPrice(q * price)}</strong>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
        {errors.items && <span className="field-error">{errors.items}</span>}

        <div className="pos-pay" role="radiogroup" aria-label="Método de pago">
          <span className="pos-label">¿Cómo pagó?</span>
          <div className="pos-pay-options">
            {PAYMENT_METHODS.map((m) => (
              <button
                key={m.key}
                type="button"
                role="radio"
                aria-checked={payment === m.key}
                className={`pos-pay-btn ${payment === m.key ? 'active' : ''}`}
                onClick={() => (setPayment(m.key), setErrors((e) => ({ ...e, paymentMethod: '' })))}
              >
                <Icon name={m.key === 'CASH' ? 'wallet' : m.key === 'CARD' ? 'receipt' : 'link'} size={18} />
                {m.label}
              </button>
            ))}
          </div>
          {errors.paymentMethod && <span className="field-error">{errors.paymentMethod}</span>}
        </div>

        <div className={`pos-more ${moreOpen ? 'open' : ''}`}>
          <button type="button" className="pos-more-toggle" onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen}>
            <span>
              <span className="pos-label">Detalles</span>
              <span className="muted small">{moreSummary}</span>
            </span>
            <Icon name={moreOpen ? 'minus' : 'plus'} size={16} />
          </button>
          {moreOpen && (
            <div className="pos-more-fields">
              <label className="field">
                Canal
                <select value={channel} onChange={(e) => setChannel(e.target.value)}>
                  {CHANNELS.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              {!seller && (
                <label className="field">
                  Fecha
                  <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
                </label>
              )}
              {!seller && (
                <label className="field">
                  <span>Hora <span className="muted small">{time ? '' : '(al cobrar)'}</span></span>
                  <span className="pos-time">
                    <input type="time" value={time} onChange={(e) => setTime(e.target.value)} onFocus={() => !time && setTime(nowTime())} />
                    {time && (
                      <button type="button" className="price-reset small" onClick={() => setTime('')} title="Usar la hora en que se cobra">
                        ahora
                      </button>
                    )}
                  </span>
                  {errors.soldAt && <span className="field-error">{errors.soldAt}</span>}
                </label>
              )}
              {!seller && sellers.length > 0 && (
                <label className="field">
                  Vendedor
                  <select value={soldBy} onChange={(e) => setSoldBy(e.target.value)}>
                    {sellers.map((s) => (
                      <option key={s.username} value={s.username}>
                        {s.name}{s.username === session?.username ? ' (yo)' : ''}
                      </option>
                    ))}
                  </select>
                  {errors.soldBy && <span className="field-error">{errors.soldBy}</span>}
                </label>
              )}
              <label className="field">
                Cliente
                <input value={customer} maxLength={120} onChange={(e) => setCustomer(e.target.value)} placeholder="Opcional" />
              </label>
              <label className="field pos-note">
                Nota
                <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Opcional" />
              </label>
            </div>
          )}
        </div>

        {error && <div className="alert pos-alert">{error}</div>}

        <div className="pos-total">
          <span>Total</span>
          <strong>{formatPrice(summary.total)}</strong>
        </div>
        {settings && summary.withCost > 0 && (
          <p className={`pos-profit small ${summary.profit < 0 ? 'is-loss' : ''}`}>
            Ganancia aprox. {formatPrice(Math.round(summary.profit))}
            {summary.withCost < lines.length && ' (sin contar productos sin costos)'}
          </p>
        )}
        <button type="submit" className="btn btn-primary btn-block pos-submit" disabled={saving || !lines.length}>
          {saving ? 'Guardando…' : lines.length ? `Cobrar ${formatPrice(summary.total)}` : 'Cobrar'}
        </button>
      </aside>

      {/* Móvil: barra fija para ir al ticket desde la grilla */}
      {lines.length > 0 && !ticketVisible && (
        <button type="button" className="pos-bar" onClick={showTicket}>
          <span><Icon name="cart" size={18} /> {summary.units} u. · <strong>{formatPrice(summary.total)}</strong></span>
          <span className="pos-bar-go">Cobrar →</span>
        </button>
      )}
    </form>
  )
}
