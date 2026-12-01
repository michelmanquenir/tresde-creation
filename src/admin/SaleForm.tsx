import { useState, type FormEvent } from 'react'
import { formatPrice, type Product } from '../data/catalog'
import { CHANNELS, PAYMENT_METHODS, salesApi, type PaymentMethod, type Sale, type SaleSeller } from '../api/sales'
import { ApiError } from '../api/client'
import { useAuth } from '../context/AuthContext'
import { computeCost, formatCost, saleSummary, type CostSettings } from '../utils/pricing'

type Props = {
  products: Product[]
  settings: CostSettings | null
  /** Para elegir quién hizo la venta (admin y trabajadores). Vacío: queda quien la registra. */
  sellers?: SaleSeller[]
  /** Vendedor: puede subir el precio (no bajarlo), fecha de hoy y sin costos ni ganancia. */
  seller?: boolean
  initialProductId?: string
  onSaved: (sale: Sale) => void
  onCancel: () => void
}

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

// Formulario para registrar una venta hecha fuera de la web (o confirmar una de la web)
export default function SaleForm({ products, settings: rawSettings, seller = false, sellers = [], initialProductId, onSaved, onCancel }: Props) {
  const settings = seller ? null : rawSettings
  const { session } = useAuth()
  const [soldBy, setSoldBy] = useState(session?.username ?? '')
  const [payment, setPayment] = useState<PaymentMethod | ''>('')
  const initial = products.find((p) => p.id === initialProductId)
  const [productId, setProductId] = useState(initial?.id ?? '')
  const [color, setColor] = useState(initial?.colors[0] ?? '')
  const [quantity, setQuantity] = useState('1')
  const [unitPrice, setUnitPrice] = useState(initial ? String(initial.price) : '')
  const [channel, setChannel] = useState<string>('WhatsApp')
  const [customer, setCustomer] = useState('')
  const [note, setNote] = useState('')
  const [date, setDate] = useState(today)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const product = products.find((p) => p.id === productId)
  const qty = Math.max(0, Math.floor(Number(quantity) || 0))
  const price = Number(unitPrice) || 0
  const total = qty * price
  const diff = product && price > 0 ? price - product.price : 0 // respecto al catálogo
  const cost = product && settings ? computeCost(product.cost, product.material, settings) : null
  // En las ventas solo se descuenta la materia prima (filamento + accesorios); la luz es solo para el precio sugerido
  const materials = cost ? cost.filament + cost.accessories : 0
  const sale = cost && settings && price > 0 && materials > 0 ? saleSummary(price, materials, settings) : null
  const overStock = !!product && qty > product.stock

  const pickProduct = (id: string) => {
    const p = products.find((x) => x.id === id)
    setProductId(id)
    setColor(p?.colors[0] ?? '')
    setUnitPrice(p ? String(p.price) : '')
    setErrors({})
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!product) errs.productId = 'Elige el producto vendido.'
    if (qty < 1) errs.quantity = 'La cantidad mínima es 1.'
    if (!(price > 0)) errs.unitPrice = 'El precio debe ser mayor a 0.'
    else if (!Number.isInteger(price)) errs.unitPrice = 'El precio debe ser un número entero.'
    else if (seller && diff < 0) errs.unitPrice = `No puedes vender bajo el precio de catálogo (${formatPrice(product!.price)}).`
    if (overStock) errs.quantity = `Solo quedan ${product!.stock} en stock.`
    if (!payment) errs.paymentMethod = 'Elige cómo pagó el cliente.'
    setErrors(errs)
    setError('')
    if (Object.keys(errs).length) return

    setSaving(true)
    try {
      const saved = await salesApi.create({
        productId,
        color: color || undefined,
        quantity: qty,
        unitPrice: price,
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

      <div className="sale-form-grid">
        <div className="sale-form-fields">
          <label className="field">
            Producto *
            <select value={productId} onChange={(e) => pickProduct(e.target.value)}>
              <option value="">Elige un producto…</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {formatPrice(p.price)} · {p.stock ? `${p.stock} en stock` : 'sin stock'}
                </option>
              ))}
            </select>
            {errors.productId && <span className="field-error">{errors.productId}</span>}
          </label>

          {product && product.colors.length > 1 && (
            <div className="field">
              Color
              <div className="swatches">
                {product.colors.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className={`swatch lg ${c === color ? 'selected' : ''}`}
                    style={{ background: c }}
                    onClick={() => setColor(c)}
                    aria-label={`Color ${c}`}
                    aria-pressed={c === color}
                  />
                ))}
              </div>
            </div>
          )}

          <div className="field-row">
            <label className="field">
              Cantidad *
              <input type="number" min={1} step={1} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              {errors.quantity && <span className="field-error">{errors.quantity}</span>}
            </label>
            <div className="field">
              <label htmlFor="sale-price">Precio final por unidad *</label>
              <input
                id="sale-price"
                type="number"
                min={0}
                step={10}
                inputMode="numeric"
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                disabled={!product}
                placeholder="Ej: 2000"
              />
              {errors.unitPrice && <span className="field-error">{errors.unitPrice}</span>}
              {product && (
                <span className="muted small">
                  Catálogo: {formatPrice(product.price)}
                  {diff !== 0 ? (
                    <>
                      {' · '}
                      <strong>{diff > 0 ? '+' : '−'}{formatPrice(Math.abs(diff))} c/u</strong>{' '}
                      <button type="button" className="price-reset" onClick={() => setUnitPrice(String(product.price))}>
                        Volver al de catálogo
                      </button>
                    </>
                  ) : (
                    ` · puedes ${seller ? 'subirlo' : 'cambiarlo'} si el producto varía`
                  )}
                </span>
              )}
            </div>
          </div>

          <div className="field-row">
            {!seller && (
              <label className="field">
                Fecha
                <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
              </label>
            )}
            <label className="field">
              Canal
              <select value={channel} onChange={(e) => setChannel(e.target.value)}>
                {CHANNELS.map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
          </div>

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

          {product && (
            <p className={`stock-msg ${product.stock === 0 ? 'is-out' : ''}`}>
              {product.stock === 0
                ? seller
                  ? 'Este producto no tiene stock. Avísale al administrador antes de venderlo.'
                  : 'Este producto no tiene stock. Si imprimiste más unidades, súmalas al stock antes de registrar la venta.'
                : `Stock: ${product.stock} → ${Math.max(0, product.stock - qty)} después de esta venta`}
            </p>
          )}
        </div>

        <aside className="sale-form-summary">
          <dl className="cost-lines">
            <div><dt>Total de la venta</dt><dd><strong>{formatPrice(total)}</strong></dd></div>
            {sale && cost ? (
              <>
                <div><dt>Filamento</dt><dd>−{formatCost(cost.filament * qty)}</dd></div>
                {cost.accessories > 0 && <div><dt>Accesorios</dt><dd>−{formatCost(cost.accessories * qty)}</dd></div>}
                <div><dt>Para la máquina ({settings?.machineReservePercent}%)</dt><dd>−{formatCost(sale.reserve * qty)}</dd></div>
                <div className={`cost-total ${sale.profit < 0 ? 'is-loss' : ''}`}>
                  <dt>Ganancia</dt><dd>{formatCost(sale.profit * qty)}</dd>
                </div>
              </>
            ) : (
              product && !seller && <p className="muted small">Este producto no tiene costos cargados: la venta se registra, pero sin ganancia calculada.</p>
            )}
          </dl>
          <button type="submit" className="btn btn-primary btn-block" disabled={saving || !product}>
            {saving ? 'Guardando…' : 'Registrar venta'}
          </button>
        </aside>
      </div>
    </form>
  )
}
