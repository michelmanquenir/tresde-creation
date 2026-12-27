import type { Sale } from '../api/sales'
import type { Product } from '../data/catalog'
import ProductImage from '../components/ProductImage'
import Icon from '../components/Icon'

export type FindProduct = (id?: string) => Product | undefined

/** Foto del producto vendido (un ícono si el producto ya se eliminó). */
export function SaleThumb({ sale, find, size = 'md' }: { sale: Sale; find: FindProduct; size?: 'sm' | 'md' | 'lg' }) {
  const product = find(sale.productId)
  return (
    <span className={`sale-thumb is-${size}`} title={sale.productName}>
      {product ? <ProductImage product={product} color={sale.color} /> : <Icon name="image" size={16} />}
    </span>
  )
}

/** Fotos de una venta con varios productos: hasta `max`, y "+N" si hay más. */
export function SaleThumbStack({ lines, find, max = 3 }: { lines: Sale[]; find: FindProduct; max?: number }) {
  // El mismo producto en dos colores se muestra una sola vez
  const unique = [...new Map(lines.map((l) => [l.productId ?? l.productName, l])).values()]
  // Si solo sobra una, cabe en el lugar del "+1"
  const shown = unique.length <= max + 1 ? unique : unique.slice(0, max)
  const rest = unique.length - shown.length
  return (
    <span className="sale-thumb-stack">
      {shown.map((l) => <SaleThumb key={l.id} sale={l} find={find} />)}
      {rest > 0 && <span className="sale-thumb is-md sale-thumb-more">+{rest}</span>}
    </span>
  )
}
