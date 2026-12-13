import { useMemo, useState, type FormEvent } from 'react'
import { formatPrice, type Product } from '../data/catalog'
import { CHANNELS, PAYMENT_METHODS, salesApi, type PaymentMethod, type Sale, type SaleSeller } from '../api/sales'
import { ApiError } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { computeCost, formatCost, type CostSettings } from '../utils/pricing'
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
  /** Recibe una venta por cada producto del detalle. */
  onSaved: (sales: Sale[]) => void
  onCancel: () => void
}

// Una línea del detalle (carrito): un producto con su color, cantidad y precio final por unidad
type Line = { productId: string; color: string; quantity: string; unitPrice: string }

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** "2026-11-14" → fecha ISO. Hoy usa la hora actual; otro día, el mediodía (evita saltos por zona horaria). */
const toSoldAt = (value: string) => {
  if (!value || value === today()) return undefined
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d, 12).toISOString()
}

const qtyOf = (l: Line) => Math.max(0, Math.floor(Number(l.quantity) || 0))
const priceOf = (l: Line) => Number(l.unitPrice) || 0
const newLine = (p: Product): Line => ({ productId: p.id, color: p.colors[0] ?? '', quantity: '1', unitPrice: String(p.price) })

// Venta con uno o varios productos: se tocan en la grilla, se ajustan cantidades y precios en el
// detalle y se registra todo junto (mismo pago, canal, cliente, fecha y vendedor).
export default function SaleForm({ products, settings: rawSettings, seller = false, sellers = [], initialProductId, onSaved, onCancel }: Props) {
  const settings = seller ? null : rawSettings
  const { session } = useAuth()
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const initial = initialProductId ? byId.get(initialProductId) : undefined

  const [lines, setLines] = useState<Line[]>(initial && initial.stock ? [newLine(initial)] : [])
  const [soldBy, setSoldBy] = useState(session?.username ?? '')
  const [payment, setPayment] = useState<PaymentMethod | ''>('')
  const [channel, setChannel] = useState<string>('WhatsApp')
  const [customer, setCustomer] = useState('')
  const [note, setNote] = useState('')
  const [date, setDate] = useState(today)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const inCart = useMemo(() => new Map(lines.map((l) => [l.productId, qtyOf(l)])), [lines])

  const update = (id: string, patch: Partial<Line>) => {
    setLines((prev) => prev.map((l) => (l.productId === id ? { ...l, ...patch } : l)))
    setErrors({})
  }

  const add = (p: Product) => {
    setLines((prev) => {
      const current = prev.find((l) => l.productId === p.id)
      if (!current) return [...prev, newLine(p)]
      const next = Math.min(p.stock ?? 0, qtyOf(current) + 1)
      return prev.map((l) => (l.productId === p.id ? { ...l, quantity: String(next) } : l))
    })
    setErrors({})
  }

  const step = (p: Product, delta: number) => {
    const l = lines.find((x) => x.productId === p.id)
    if (!l) return
    update(p.id, { quantity: String(Math.min(p.stock ?? 0, Math.max(1, qtyOf(l) + delta))) })
  }

  const remove = (id: string) => {
    setLines((prev) => prev.filter((l) => l.productId !== id))
    setErrors({})
  }

  // Totales y costos de todo el detalle
  const summary = useMemo(() => {
    let units = 0, total = 0, filament = 0, accessories = 0, reserve = 0, profit = 0, withCost = 0
    for (const l of lines) {
      const p = byId.get(l.productId)
      if (!p) continue
      const q = qtyOf(l)
      const lineTotal = q * priceOf(l)
      units += q
      total += lineTotal
      const cost = settings ? computeCost(p.cost, p.material, settings) : null
      // En las ventas solo se descuenta la materia prima (filamento + accesorios); la luz es solo para el precio sugerido
      if (cost && cost.filament + cost.accessories > 0) {
        withCost++
        const lineReserve = (lineTotal * (settings?.machineReservePercent ?? 0)) / 100
        filament += cost.filament * q
        accessories += cost.accessories * q
        reserve += lineReserve
        // La ganancia solo suma los productos con costos (igual que en el listado de ventas)
        profit += lineTotal - (cost.filament + cost.accessories) * q - lineReserve
      }
    }
    return { units, total, filament, accessories, reserve, profit, withCost }
  }, [lines, byId, settings])

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!lines.length) errs.items = 'Agrega al menos un producto a la venta.'
    lines.forEach((l, i) => {
      const p = byId.get(l.productId)
      if (!p) return
      const q = qtyOf(l)
      const price = priceOf(l)
      if (q < 1) errs[`items[${i}].quantity`] = 'Mínimo 1.'
      else if (q > (p.stock ?? 0)) errs[`items[${i}].quantity`] = `Solo quedan ${p.stock}.`
      if (!(price > 0)) errs[`items[${i}].unitPrice`] = 'El precio debe ser mayor a 0.'
      else if (!Number.isInteger(price)) errs[`items[${i}].unitPrice`] = 'Debe ser un número entero.'
      else if (seller && price < p.price) errs[`items[${i}].unitPrice`] = `No puede ser menor al de catálogo (${formatPrice(p.price)}).`
    })
    if (!payment) errs.paymentMethod = 'Elige cómo pagó el cliente.'
    setErrors(errs)
    setError(Object.keys(errs).some((k) => k.startsWith('items[')) ? 'Revisa los productos marcados en el detalle.' : '')
    if (Object.keys(errs).length) return

    setSaving(true)
    try {
      const saved = await salesApi.createBatch({
        items: lines.map((l) => ({ productId: l.productId, color: l.color || undefined, quantity: qtyOf(l), unitPrice: priceOf(l) })),
        channel,
        customer: customer.trim() || undefined,
        note: note.trim() || undefined,
        soldAt: seller ? undefined : toSoldAt(date),
        paymentMethod: payment as PaymentMethod,
        soldBy: seller ? undefined : soldBy || undefined,
      })
      onSaved(saved)
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors)
        setError(err.message)
      } else setError('No se pudo registrar la venta.')
      setSaving(false)
    }
  }

  return (
    <form className="panel sale-form" onSubmit={onSubmit} noValidate>
      <div className="sale-form-head">
        <h2 className="legend">Registrar venta</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancelar</button>
      </div>
      {error && <div className="alert">{error}</div>}

      <div className="dpick">
        <SaleProductPicker products={products} inCart={inCart} onAdd={add} />

        {/* ── Detalle de la venta (carrito) ── */}
        <section className="dpick-detail" aria-label="Detalle de la venta">
          <h3 className="dpick-title">
            Detalle de la venta
            <span className="muted small">
              {lines.length ? `${lines.length} ${lines.length === 1 ? 'producto' : 'productos'} · ${summary.units} u.` : ''}
            </span>
          </h3>
          {lines.length === 0 ? (
            <div className="dpick-empty">
              <Icon name="cart" size={28} />
              <p className="muted small">Toca los productos de la grilla para agregarlos. Puedes agregar varios a la misma venta.</p>
            </div>
          ) : (
            <ul className="dpick-lines sale-lines">
              {lines.map((l, i) => {
                const p = byId.get(l.productId)
                if (!p) return null
                const q = qtyOf(l)
                const price = priceOf(l)
                const diff = price > 0 ? price - p.price : 0
                const qtyError = errors[`items[${i}].quantity`]
                const priceError = errors[`items[${i}].unitPrice`]
                return (
                  <li key={l.productId} className={`sale-line ${qtyError || priceError ? 'has-error' : ''}`}>
                    <div className="sale-line-top">
                      <span className="dpick-line-thumb"><ProductImage product={p} /></span>
                      <span className="dpick-line-info">
                        <strong title={p.name}>{p.name}</strong>
                        <span className="muted small">Stock {p.stock} → {Math.max(0, (p.stock ?? 0) - q)}</span>
                      </span>
                      <button type="button" className="icon-btn danger" onClick={() => remove(p.id)} title="Quitar" aria-label={`Quitar ${p.name}`}>
                        <Icon name="trash" size={16} />
                      </button>
                    </div>

                    {p.colors.length > 1 && (
                      <div className="swatches sale-line-colors" role="radiogroup" aria-label={`Color de ${p.name}`}>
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

                    <div className="sale-line-controls">
                      <span className="qty dpick-qty">
                        <button type="button" onClick={() => step(p, -1)} disabled={q <= 1} aria-label={`Restar una unidad de ${p.name}`}>
                          <Icon name="minus" size={14} />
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
                      <span className="sale-line-x">×</span>
                      <label className="sale-line-price">
                        <span className="sr-only">Precio final por unidad de {p.name}</span>
                        <span className="sale-line-currency">$</span>
                        <input
                          type="number"
                          min={0}
                          step={10}
                          inputMode="numeric"
                          value={l.unitPrice}
                          onChange={(e) => update(p.id, { unitPrice: e.target.value })}
                        />
                      </label>
                      <strong className="sale-line-total">{formatPrice(q * price)}</strong>
                    </div>

                    {diff !== 0 && !priceError && (
                      <span className="muted small">
                        Catálogo {formatPrice(p.price)} · <strong>{diff > 0 ? '+' : '−'}{formatPrice(Math.abs(diff))} c/u</strong>{' '}
                        <button type="button" className="price-reset" onClick={() => update(p.id, { unitPrice: String(p.price) })}>
                          Volver al de catálogo
                        </button>
                      </span>
                    )}
                    {qtyError && <span className="field-error">{qtyError}</span>}
                    {priceError && <span className="field-error">{priceError}</span>}
                  </li>
                )
              })}
            </ul>
          )}
          {errors.items && <span className="field-error">{errors.items}</span>}
          {lines.length > 0 && (
            <p className="dpick-total sale-cart-total">
              Total <strong>{formatPrice(summary.total)}</strong>
            </p>
          )}
          <p className="muted small">
            El precio por unidad se puede {seller ? 'subir' : 'cambiar'} si el producto varía.
          </p>
        </section>
      </div>

      <div className="sale-form-grid">
        <div className="sale-form-fields">
          <div className="field-row">
            <div className="field">
              Método de pago *
              <div className="chips pay-chips" role="radiogroup" aria-label="Método de pago">
                {PAYMENT_METHODS.map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    role="radio"
                    aria-checked={payment === m.key}
                    className={`chip sm ${payment === m.key ? 'active' : ''}`}
                    onClick={() => setPayment(m.key)}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {errors.paymentMethod && <span className="field-error">{errors.paymentMethod}</span>}
            </div>
            <label className="field">
              Canal
              <select value={channel} onChange={(e) => setChannel(e.target.value)}>
                {CHANNELS.map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
          </div>

          <div className="field-row">
            {!seller && (
              <label className="field">
                Fecha
                <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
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
          </div>

          <div className="field-row">
            <label className="field">
              <span>Cliente <span className="muted small">(opcional)</span></span>
              <input value={customer} maxLength={120} onChange={(e) => setCustomer(e.target.value)} placeholder="Ej: Camila R." />
            </label>
            <label className="field">
              <span>Nota <span className="muted small">(opcional)</span></span>
              <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Ej: retiro en metro" />
            </label>
          </div>
        </div>

        <aside className="sale-form-summary">
          <dl className="cost-lines">
            <div>
              <dt>Total de la venta{summary.units ? ` (${summary.units} u.)` : ''}</dt>
              <dd><strong>{formatPrice(summary.total)}</strong></dd>
            </div>
            {settings && summary.withCost > 0 && (
              <>
                <div><dt>Filamento</dt><dd>−{formatCost(summary.filament)}</dd></div>
                {summary.accessories > 0 && <div><dt>Accesorios</dt><dd>−{formatCost(summary.accessories)}</dd></div>}
                <div><dt>Para la máquina ({settings.machineReservePercent}%)</dt><dd>−{formatCost(summary.reserve)}</dd></div>
                <div className={`cost-total ${summary.profit < 0 ? 'is-loss' : ''}`}>
                  <dt>Ganancia</dt><dd>{formatCost(summary.profit)}</dd>
                </div>
              </>
            )}
            {settings && lines.length > summary.withCost && (
              <p className="muted small">
                {lines.length - summary.withCost === 1 ? 'Un producto no tiene' : `${lines.length - summary.withCost} productos no tienen`} costos cargados: se registran, pero sin ganancia calculada.
              </p>
            )}
          </dl>
          <button type="submit" className="btn btn-primary btn-block" disabled={saving || !lines.length}>
            {saving
              ? 'Guardando…'
              : lines.length > 1
                ? `Registrar venta · ${lines.length} productos`
                : 'Registrar venta'}
          </button>
        </aside>
      </div>
    </form>
  )
}
