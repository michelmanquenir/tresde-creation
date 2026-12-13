import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { LOW_STOCK, formatPrice, productCategories, type Product } from '../data/catalog'
import { useCategories } from '../context/CategoriesContext'
import Icon from '../components/Icon'
import ProductImage from '../components/ProductImage'

// Selector visual del producto a vender: buscador, categorías y tarjetas con foto, precio y stock.
// Una vez elegido se muestra compacto con un botón "Cambiar".

type Sort = 'name' | 'priceAsc' | 'priceDesc' | 'stock'
const SORTS: { key: Sort; label: string }[] = [
  { key: 'name', label: 'Nombre A-Z' },
  { key: 'stock', label: 'Más stock' },
  { key: 'priceAsc', label: 'Precio menor' },
  { key: 'priceDesc', label: 'Precio mayor' },
]

const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

type Props = {
  products: Product[]
  value: string
  onPick: (id: string) => void
  error?: string
}

export default function SaleProductPicker({ products, value, onPick, error }: Props) {
  const { categories, getCategory } = useCategories()
  const selected = products.find((p) => p.id === value)
  const [browsing, setBrowsing] = useState(!selected)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [onlyStock, setOnlyStock] = useState(true)
  const [sort, setSort] = useState<Sort>('name')
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (browsing) search.current?.focus({ preventScroll: true })
  }, [browsing])

  // Solo las categorías que tienen productos
  const usedCategories = useMemo(
    () => categories.filter((c) => products.some((p) => productCategories(p).includes(c.slug))),
    [categories, products],
  )

  const results = useMemo(() => {
    const words = normalize(query).split(/\s+/).filter(Boolean)
    const list = products.filter((p) => {
      if (onlyStock && !p.stock) return false
      if (category && !productCategories(p).includes(category)) return false
      const text = normalize(`${p.name} ${getCategory(p.category)?.name ?? ''} ${p.material}`)
      return words.every((w) => text.includes(w))
    })
    return list.sort((a, b) => {
      if (sort === 'stock') return (b.stock ?? 0) - (a.stock ?? 0) || a.name.localeCompare(b.name, 'es')
      if (sort === 'priceAsc') return a.price - b.price
      if (sort === 'priceDesc') return b.price - a.price
      return a.name.localeCompare(b.name, 'es')
    })
  }, [products, query, category, onlyStock, sort, getCategory])

  const outOfStockHidden = onlyStock ? products.filter((p) => !p.stock).length : 0

  const pick = (p: Product) => {
    if (!p.stock) return
    onPick(p.id)
    setBrowsing(false)
  }

  // Enter en el buscador con un solo resultado lo elige directo
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const available = results.filter((p) => p.stock)
    if (available.length === 1) pick(available[0])
  }

  if (selected && !browsing) {
    return (
      <div className="field">
        Producto *
        <div className="spick-selected">
          <span className="spick-selected-thumb"><ProductImage product={selected} /></span>
          <span className="spick-selected-info">
            <strong>{selected.name}</strong>
            <span className="muted small">
              {getCategory(selected.category)?.name ?? ''}
              {selected.material ? ` · ${selected.material}` : ''}
            </span>
            <span className="spick-selected-meta">
              <strong>{formatPrice(selected.price)}</strong>
              <span className={`dpick-stock ${!selected.stock ? 'is-out' : selected.stock <= LOW_STOCK ? 'is-low' : ''}`}>
                {selected.stock ? `${selected.stock} en stock` : 'Sin stock'}
              </span>
            </span>
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBrowsing(true)}>
            <Icon name="search" size={15} /> Cambiar
          </button>
        </div>
        {error && <span className="field-error">{error}</span>}
      </div>
    )
  }

  return (
    <div className="field">
      <span className="spick-head">
        Producto *
        {selected && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBrowsing(false)}>
            Volver a “{selected.name}”
          </button>
        )}
      </span>
      <section className="dpick-browse spick" aria-label="Elegir producto">
        <div className="dpick-tools">
          <div className="search dpick-search">
            <Icon name="search" size={18} />
            <input
              ref={search}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onSearchKey}
              placeholder="Buscar por nombre, categoría o material…"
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

        <div className="spick-filters">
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
                  <Icon name={c.icon} size={14} /> {c.name}
                </button>
              ))}
            </div>
          )}
          <label className="check spick-only-stock">
            <input type="checkbox" checked={onlyStock} onChange={(e) => setOnlyStock(e.target.checked)} /> Solo con stock
          </label>
        </div>

        <p className="muted small dpick-count">
          {results.length} {results.length === 1 ? 'producto' : 'productos'}
          {outOfStockHidden > 0 && ` · ${outOfStockHidden} sin stock ocultos`}
          {results.filter((p) => p.stock).length === 1 && query && ' · Enter para elegirlo'}
        </p>

        {results.length === 0 ? (
          <div className="dpick-empty">
            <Icon name="search" size={28} />
            <p className="muted">{query ? `No hay productos que coincidan con “${query}”.` : 'No hay productos en este filtro.'}</p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => (setQuery(''), setCategory(''), setOnlyStock(false))}>
              Ver todos
            </button>
          </div>
        ) : (
          <ul className="dpick-grid spick-grid">
            {results.map((p) => {
              const out = !p.stock
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    className={`dpick-card spick-card ${p.id === value ? 'is-added' : ''} ${out ? 'is-out' : ''}`}
                    onClick={() => pick(p)}
                    disabled={out}
                    aria-label={`${p.name}, ${formatPrice(p.price)}, ${out ? 'sin stock' : `${p.stock} en stock`}`}
                  >
                    <span className="dpick-thumb">
                      <ProductImage product={p} />
                      <span className={`spick-stock-badge ${out ? 'is-out' : (p.stock ?? 0) <= LOW_STOCK ? 'is-low' : ''}`}>
                        {out ? 'Sin stock' : `${p.stock} u.`}
                      </span>
                      {p.id === value && <span className="dpick-badge"><Icon name="check" size={14} /></span>}
                    </span>
                    <span className="dpick-name">{p.name}</span>
                    <span className="spick-price">{formatPrice(p.price)}</span>
                    {p.colors.length > 1 && (
                      <span className="dpick-colors" aria-hidden="true">
                        {p.colors.slice(0, 6).map((c) => <span key={c} className="swatch sm" style={{ background: c }} />)}
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>
      {error && <span className="field-error">{error}</span>}
    </div>
  )
}
