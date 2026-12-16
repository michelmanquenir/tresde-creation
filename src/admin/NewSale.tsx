import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { Product } from '../data/catalog'
import { adminApi } from '../api/products'
import { salesApi, type Sale, type SaleSeller } from '../api/sales'
import { useCostSettings } from '../api/settings'
import { isSeller } from '../auth/authService'
import { useAuth } from '../context/AuthContext'
import { useProducts } from '../context/ProductsContext'
import { savedNotice } from '../utils/salesStats'
import Icon from '../components/Icon'
import SaleForm from './SaleForm'

// Pantalla propia para registrar ventas (caja): solo la grilla de productos y el ticket.
// Después de cobrar queda lista para la siguiente venta. El historial y los gráficos están en /admin/ventas.

type Shell = {
  products: Product[] | null
  settings: ReturnType<typeof useCostSettings>
  sellers: SaleSeller[]
  seller: boolean
  reload: () => void
}

export default function NewSale() {
  const { session } = useAuth()
  return isSeller(session?.role) ? <SellerNewSale /> : <AdminNewSale />
}

function AdminNewSale() {
  const settings = useCostSettings()
  const [products, setProducts] = useState<Product[] | null>(null)
  const [sellers, setSellers] = useState<SaleSeller[]>([])
  const load = () => adminApi.list().then(setProducts).catch(() => setProducts((p) => p ?? []))
  useEffect(() => {
    load()
    salesApi.sellers().then(setSellers).catch(() => {})
  }, [])
  return <Pos products={products} settings={settings} sellers={sellers} seller={false} reload={load} />
}

function SellerNewSale() {
  const { visibleProducts, status } = useProducts()
  const products = useMemo(() => (status === 'loading' ? null : visibleProducts), [visibleProducts, status])
  return <Pos products={products} settings={null} sellers={[]} seller reload={() => {}} />
}

function Pos({ products, settings, sellers, seller, reload }: Shell) {
  const [params, setParams] = useSearchParams()
  const presetProduct = params.get('producto') ?? undefined
  const { reload: reloadStore } = useProducts()
  const [formKey, setFormKey] = useState(0)
  const [notice, setNotice] = useState('')

  const onSaved = (saved: Sale[]) => {
    setNotice(savedNotice(saved))
    setFormKey((k) => k + 1) // ticket limpio para la siguiente venta
    if (presetProduct) setParams({}, { replace: true })
    reload()
    reloadStore() // actualiza el stock que se muestra
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <>
      <div className="admin-title pos-title">
        <div>
          <Link to="/admin/ventas" className="back-link"><Icon name="back" size={16} /> {seller ? 'Mis ventas' : 'Ventas'}</Link>
          <h1>Nueva venta</h1>
        </div>
      </div>

      {notice && (
        <div className="alert alert-ok pos-notice" role="status">
          <span><Icon name="check" size={16} /> {notice}</span>
          <button type="button" className="icon-btn" onClick={() => setNotice('')} aria-label="Cerrar aviso">
            <Icon name="close" size={16} />
          </button>
        </div>
      )}

      {!products ? (
        <p className="muted small">Cargando productos…</p>
      ) : (
        <SaleForm
          key={`${formKey}-${presetProduct ?? ''}`}
          seller={seller}
          products={products}
          settings={settings}
          sellers={sellers}
          initialProductId={presetProduct}
          onSaved={onSaved}
        />
      )}
    </>
  )
}
