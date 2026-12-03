import { useMemo, useState, type FormEvent } from 'react'
import { LOW_STOCK, type Product } from '../data/catalog'
import { deliveriesApi, type Delivery, type Recipient } from '../api/deliveries'
import { ApiError } from '../api/client'
import { ROLE_LABEL } from '../auth/authService'
import { useCategories } from '../context/CategoriesContext'
import Icon from '../components/Icon'
import ProductImage from '../components/ProductImage'

type Props = {
  products: Product[]
  recipients: Recipient[]
  /** Producto ya agregado al detalle (ej. recién creado). */
  initialProductId?: string
  onSaved: (delivery: Delivery) => void
  onCancel: () => void
}

/** Línea del detalle: producto y cantidad (texto, para poder borrar y escribir). */
type Line = { productId: string; quantity: string }

type Sort = 'new' | 'name' | 'stock'
const SORTS: { key: Sort; label: string }[] = [
  { key: 'new', label: 'Más nuevos' },
  { key: 'name', label: 'Nombre (A-Z)' },
  { key: 'stock', label: 'Menos stock' },
]

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** "2026-11-14" → fecha ISO. Hoy usa la hora actual; otro día, el mediodía (evita saltos por zona horaria). */
const toDeliveredAt = (value: string) => {
  if (!value || value === today()) return undefined
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d, 12).toISOString()
}

/** Ignora mayúsculas y tildes: "dragon" encuentra "Dragón". */
const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const units = (n: number) => `${n} ${n === 1 ? 'unidad' : 'unidades'}`

// Formulario para registrar una entrega de inventario: se buscan los productos (con foto) y se arma el detalle
export default function DeliveryForm({ products, recipients, initialProductId, onSaved, onCancel }: Props) {
  const { categories, getCategory } = useCategories()
  const [recipient, setRecipient] = useState(recipients.length === 1 ? recipients[0].username : '')
  const [date, setDate] = useState(today)
  const [note, setNote] = useState('')
  const [lines, setLines] = useState<Line[]>(() =>
    products.some((p) => p.id === initialProductId) ? [{ productId: initialProductId!, quantity: '1' }] : [],
  )
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [sort, setSort] = useState<Sort>('new')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const qtyOf = (l: Line) => Math.max(0, Math.floor(Number(l.quantity) || 0))
  const total = lines.reduce((sum, l) => sum + qtyOf(l), 0)
  const inDetail = new Map(lines.map((l) => [l.productId, qtyOf(l)]))

  // Resultados del buscador
  const results = useMemo(() => {
    const words = normalize(query).split(/\s+/).filter(Boolean)
    const list = products.filter((p) => {
      if (category && p.category !== category && !p.categories?.includes(category)) return false
      const text = normalize(`${p.name} ${getCategory(p.category)?.name ?? ''} ${p.material}`)
      return words.every((w) => text.includes(w))
    })
    return list.sort((a, b) =>
      sort === 'name'
        ? a.name.localeCompare(b.name, 'es')
        : sort === 'stock'
          ? a.stock - b.stock || a.name.localeCompare(b.name, 'es')
          : (b.createdAt ?? '').localeCompare(a.createdAt ?? ''),
    )
  }, [products, query, category, sort, getCategory])

  // Solo las categorías que tienen productos
  const usedCategories = categories.filter((c) => products.some((p) => p.category === c.slug || p.categories?.includes(c.slug)))

  /** Agrega el producto al detalle (o suma 1 si ya estaba). */
  const add = (p: Product) => {
    setErrors(({ items: _ok, ...rest }) => rest)
    setLines((prev) =>
      prev.some((l) => l.productId === p.id)
        ? prev.map((l) => (l.productId === p.id ? { ...l, quantity: String(qtyOf(l) + 1) } : l))
        : [...prev, { productId: p.id, quantity: '1' }],
    )
  }
  const setQty = (productId: string, quantity: string) =>
    setLines((prev) => prev.map((l) => (l.productId === productId ? { ...l, quantity } : l)))
  const step = (productId: string, delta: number) =>
    setLines((prev) =>
      prev.map((l) => (l.productId === productId ? { ...l, quantity: String(Math.max(1, qtyOf(l) + delta)) } : l)),
    )
  const remove = (productId: string) => setLines((prev) => prev.filter((l) => l.productId !== productId))

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    if (!recipient) errs.recipientUsername = 'Elige a quién le entregas.'
    if (lines.length === 0) errs.items = 'Busca y agrega al menos un producto.'
    else if (lines.some((l) => qtyOf(l) < 1)) errs.items = 'Cada producto debe tener al menos 1 unidad.'
    setErrors(errs)
    setError('')
    if (Object.keys(errs).length) return

    setSaving(true)
    try {
      const saved = await deliveriesApi.create({
        recipientUsername: recipient,
        deliveredAt: toDeliveredAt(date),
        note: note.trim() || undefined,
        items: lines.map((l) => ({ productId: l.productId, quantity: qtyOf(l) })),
      })
      onSaved(saved)
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors)
        setError(err.message)
      } else setError('No se pudo registrar la entrega.')
      setSaving(false)
    }
  }

  return (
    <form className="panel delivery-form" onSubmit={onSubmit} noValidate>
      <div className="sale-form-head">
        <h2 className="legend">Nueva entrega</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancelar</button>
      </div>
      {error && <div className="alert">{error}</div>}

      {recipients.length === 0 ? (
        <p className="muted">No hay otros usuarios en el panel. Crea un usuario en “Usuarios” para poder entregarle inventario.</p>
      ) : (
        <>
          <div className="field-row">
            <label className="field">
              Entregar a *
              <select value={recipient} onChange={(e) => setRecipient(e.target.value)}>
                <option value="">Elige un usuario…</option>
                {recipients.map((r) => (
                  <option key={r.username} value={r.username}>
                    {r.name} · {ROLE_LABEL[r.role]}
                  </option>
                ))}
              </select>
              {errors.recipientUsername && <span className="field-error">{errors.recipientUsername}</span>}
            </label>
            <label className="field">
              Fecha de entrega
              <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
              {errors.deliveredAt && <span className="field-error">{errors.deliveredAt}</span>}
            </label>
          </div>

          <div className="dpick">
            {/* ── Buscar productos ── */}
            <section className="dpick-browse" aria-label="Buscar productos">
              <div className="dpick-tools">
                <div className="search dpick-search">
                  <Icon name="search" size={18} />
                  <input
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar producto, categoría o material…"
                    aria-label="Buscar producto"
                  />
                  {query && (
                    <button type="button" className="dpick-clear" onClick={() => setQuery('')} aria-label="Borrar búsqueda">
                      <Icon name="close" size={16} />
                    </button>
                  )}
                </div>
                <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Ordenar">
                  {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
              </div>

              {usedCategories.length > 1 && (
                <div className="chips dpick-cats" role="group" aria-label="Categoría">
                  <button type="button" className={`chip sm ${!category ? 'active' : ''}`} aria-pressed={!category} onClick={() => setCategory('')}>
                    Todas
                  </button>
                  {usedCategories.map((c) => (
                    <button
                      key={c.slug}
                      type="button"
                      className={`chip sm ${category === c.slug ? 'active' : ''}`}
                      aria-pressed={category === c.slug}
                      onClick={() => setCategory(category === c.slug ? '' : c.slug)}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}

              <p className="muted small dpick-count">
                {results.length === products.length
                  ? `${products.length} productos · toca uno para agregarlo`
                  : `${results.length} de ${products.length} productos`}
              </p>

              {results.length === 0 ? (
                <div className="dpick-empty">
                  <Icon name="search" size={28} />
                  <p className="muted">No hay productos que coincidan con “{query}”.</p>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => (setQuery(''), setCategory(''))}>
                    Ver todos
                  </button>
                </div>
              ) : (
                <ul className="dpick-grid">
                  {results.map((p) => {
                    const added = inDetail.get(p.id)
                    return (
                      <li key={p.id}>
                        <button
                          type="button"
                          className={`dpick-card ${added !== undefined ? 'is-added' : ''}`}
                          onClick={() => add(p)}
                          aria-label={`${added !== undefined ? 'Sumar una unidad de' : 'Agregar'} ${p.name}`}
                        >
                          <span className="dpick-thumb">
                            <ProductImage product={p} />
                            {added !== undefined && <span className="dpick-badge">{added}</span>}
                            {p.hidden && <span className="dpick-hidden">Oculto</span>}
                          </span>
                          <span className="dpick-name">{p.name}</span>
                          <span className="dpick-meta">
                            <span className="muted">{getCategory(p.category)?.name ?? ''}</span>
                            <span className={`dpick-stock ${!p.stock ? 'is-out' : p.stock <= LOW_STOCK ? 'is-low' : ''}`}>
                              {p.stock ? `${p.stock} en stock` : 'Sin stock'}
                            </span>
                          </span>
                          {p.colors.length > 0 && (
                            <span className="dpick-colors" aria-hidden="true">
                              {p.colors.slice(0, 5).map((c) => <span key={c} className="swatch sm" style={{ background: c }} />)}
                            </span>
                          )}
                          <span className="dpick-add" aria-hidden="true">
                            <Icon name="plus" size={14} /> {added !== undefined ? 'Sumar 1' : 'Agregar'}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            {/* ── Detalle de la entrega ── */}
            <section className="dpick-detail" aria-label="Detalle de la entrega">
              <h3 className="dpick-title">
                Detalle * <span className="muted small">{lines.length ? `${lines.length} ${lines.length === 1 ? 'producto' : 'productos'}` : ''}</span>
              </h3>
              {lines.length === 0 ? (
                <div className="dpick-empty">
                  <Icon name="truck" size={28} />
                  <p className="muted small">Busca los productos a la izquierda y tócalos para agregarlos aquí.</p>
                </div>
              ) : (
                <ul className="dpick-lines">
                  {lines.map((l) => {
                    const p = byId.get(l.productId)
                    if (!p) return null
                    return (
                      <li key={l.productId} className="dpick-line">
                        <span className="dpick-line-thumb"><ProductImage product={p} /></span>
                        <span className="dpick-line-info">
                          <strong>{p.name}</strong>
                          <span className="muted small">
                            Stock {p.stock} → {p.stock + qtyOf(l)} al aceptar
                          </span>
                        </span>
                        <span className="qty dpick-qty">
                          <button type="button" onClick={() => step(p.id, -1)} disabled={qtyOf(l) <= 1} aria-label={`Restar una unidad de ${p.name}`}>
                            <Icon name="minus" size={14} />
                          </button>
                          <input
                            type="number"
                            min={1}
                            step={1}
                            inputMode="numeric"
                            value={l.quantity}
                            onChange={(e) => setQty(p.id, e.target.value)}
                            onBlur={() => qtyOf(l) < 1 && setQty(p.id, '1')}
                            aria-label={`Cantidad de ${p.name}`}
                          />
                          <button type="button" onClick={() => step(p.id, 1)} aria-label={`Sumar una unidad de ${p.name}`}>
                            <Icon name="plus" size={14} />
                          </button>
                        </span>
                        <button type="button" className="icon-btn danger" onClick={() => remove(p.id)} title="Quitar" aria-label={`Quitar ${p.name}`}>
                          <Icon name="trash" size={16} />
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
              {errors.items && <span className="field-error">{errors.items}</span>}
              {total > 0 && <p className="dpick-total">Total: <strong>{units(total)}</strong></p>}
            </section>
          </div>

          <label className="field">
            <span>Comentario <span className="muted small">(opcional)</span></span>
            <textarea rows={2} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="Ej: van en la caja azul, 2 tienen detalles en la argolla" />
          </label>

          <div className="delivery-form-foot">
            <span className="muted">
              {total > 0 ? `${units(total)} en total` : 'Sin productos aún'}
              {' · '}el stock se suma cuando la acepten
            </span>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Icon name="truck" size={18} /> {saving ? 'Registrando…' : 'Registrar entrega'}
            </button>
          </div>
        </>
      )}
    </form>
  )
}
