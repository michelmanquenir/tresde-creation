import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { LOW_STOCK, formatPrice, productCategories, type Product } from '../data/catalog'
import { useCategories } from '../context/CategoriesContext'
import Icon from '../components/Icon'
import ProductImage from '../components/ProductImage'

// Grilla para agregar productos a la venta (como un carrito): buscador, categorías y tarjetas
// con foto, precio y stock. Tocar una tarjeta agrega el producto (o suma una unidad si ya está).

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
  /** Unidades ya agregadas por producto (para el sello y para no pasarse del stock). */
  inCart: Map<string, number>
  onAdd: (p: Product) => void
}

export default function SaleProductPicker({ products, inCart, onAdd }: Props) {
  const { categories, getCategory } = useCategories()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [onlyStock, setOnlyStock] = useState(true)
  const [sort, setSort] = useState<Sort>('name')
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    search.current?.focus({ preventScroll: true })
  }, [])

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

  const left = (p: Product) => (p.stock ?? 0) - (inCart.get(p.id) ?? 0)
  const outOfStockHidden = onlyStock ? products.filter((p) => !p.stock).length : 0

  // Enter en el buscador con un solo resultado lo agrega y limpia la búsqueda (para seguir con el siguiente)
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const available = results.filter((p) => left(p) > 0)
    if (available.length === 1) {
      onAdd(available[0])
      setQuery('')
    }
  }

  return (
    <section className="dpick-browse spick" aria-label="Agregar productos">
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
        {results.length} {results.length === 1 ? 'producto' : 'productos'} · toca uno para agregarlo
        {outOfStockHidden > 0 && ` · ${outOfStockHidden} sin stock ocultos`}
        {query && results.filter((p) => left(p) > 0).length === 1 && ' · Enter para agregarlo'}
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
            const added = inCart.get(p.id)
            const remaining = left(p)
            const blocked = remaining <= 0
            return (
              <li key={p.id}>
                <button
                  type="button"
                  className={`dpick-card spick-card ${added ? 'is-added' : ''} ${blocked ? 'is-out' : ''}`}
                  onClick={() => onAdd(p)}
                  disabled={blocked}
                  aria-label={`${added ? 'Sumar una unidad de' : 'Agregar'} ${p.name}, ${formatPrice(p.price)}, ${p.stock ? `${p.stock} en stock` : 'sin stock'}`}
                >
                  <span className="dpick-thumb">
                    <ProductImage product={p} />
                    <span className={`spick-stock-badge ${!p.stock ? 'is-out' : remaining <= LOW_STOCK ? 'is-low' : ''}`}>
                      {!p.stock ? 'Sin stock' : added ? `Quedan ${remaining}` : `${p.stock} u.`}
                    </span>
                    {added ? <span className="dpick-badge">{added}</span> : null}
                  </span>
                  <span className="dpick-name">{p.name}</span>
                  <span className="spick-price">{formatPrice(p.price)}</span>
                  <span className="dpick-add" aria-hidden="true">
                    {blocked ? (p.stock ? 'Todo el stock agregado' : 'Sin stock') : (<><Icon name="plus" size={14} /> {added ? 'Sumar 1' : 'Agregar'}</>)}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
