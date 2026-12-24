import { Suspense, lazy, useEffect, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { ProductsProvider } from './context/ProductsContext'
import { CategoriesProvider } from './context/CategoriesContext'
import { CartProvider } from './context/CartContext'
import Navbar from './components/Navbar'
import Footer from './components/Footer'
import CartDrawer from './components/CartDrawer'
import Home from './pages/Home'
import CategoryPage from './pages/CategoryPage'
import ProductPage from './pages/ProductPage'
import CustomOrder from './pages/CustomOrder'
import NotFound from './pages/NotFound'
import Account from './pages/account/Account'
const AdminLayout = lazy(() => import('./admin/AdminLayout'))
const AdminDashboard = lazy(() => import('./admin/AdminDashboard'))
const AdminSettings = lazy(() => import('./admin/AdminSettings'))
const AdminSales = lazy(() => import('./admin/AdminSales'))
const AdminAccessories = lazy(() => import('./admin/AdminAccessories'))
const AdminFilaments = lazy(() => import('./admin/AdminFilaments'))
const AdminSalesDetail = lazy(() => import('./admin/AdminSalesDetail'))
const AdminUsers = lazy(() => import('./admin/AdminUsers'))
const AdminCategories = lazy(() => import('./admin/AdminCategories'))
const AdminClosings = lazy(() => import('./admin/AdminClosings'))
const AdminDeliveries = lazy(() => import('./admin/AdminDeliveries'))
const AdminInventory = lazy(() => import('./admin/AdminInventory'))
const AdminQr = lazy(() => import('./admin/AdminQr'))
const AdminKeychain = lazy(() => import('./admin/AdminKeychain'))
const SellerSales = lazy(() => import('./admin/SellerSales'))
const NewSale = lazy(() => import('./admin/NewSale'))
const SellerProducts = lazy(() => import('./admin/SellerProducts'))
import { isSeller } from './auth/authService'
import { PANEL_LOGIN_PATH } from './auth/panelAccess'
import { useAuth } from './context/AuthContext'
const AdminProducts = lazy(() => import('./admin/AdminProducts'))
const AdminProductForm = lazy(() => import('./admin/AdminProductForm'))
const AdminLogin = lazy(() => import('./admin/AdminLogin'))
import RequireAuth from './admin/RequireAuth'
import { AuthProvider } from './context/AuthContext'
import { ThemeProvider } from './context/ThemeContext'

function ScrollToTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  return null
}

// Reinicia el estado del componente al cambiar de producto
function KeyedById({ children }: { children: (id?: string) => ReactNode }) {
  const { id } = useParams()
  return <>{children(id)}</>
}

// El vendedor ve su propia pantalla de ventas (sin costos, ganancias ni ventas de otros)
function SalesPage() {
  const { session } = useAuth()
  const { search } = useLocation()
  // Enlaces antiguos (?producto= / ?nueva=1) abren la pantalla de venta
  const params = new URLSearchParams(search)
  if (params.has('producto') || params.has('nueva')) {
    const id = params.get('producto')
    return <Navigate to={`/admin/ventas/nueva${id ? `?producto=${encodeURIComponent(id)}` : ''}`} replace />
  }
  return isSeller(session?.role) ? <SellerSales /> : <AdminSales />
}

// El vendedor ve los productos publicados sin costos ni edición, con botón para vender
function ProductsPage() {
  const { session } = useAuth()
  return isSeller(session?.role) ? <SellerProducts /> : <AdminProducts />
}

// Diseño de la tienda pública
function StoreLayout() {
  return (
    <>
      <Navbar />
      <main>
        <Outlet />
      </main>
      <Footer />
      <CartDrawer />
    </>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
      <AuthProvider>
      <CategoriesProvider>
      <ProductsProvider>
        <CartProvider>
          <ScrollToTop />
          {/* El panel se descarga aparte: los visitantes de la tienda no bajan su código */}
          <Suspense fallback={<div className="page-loading" aria-busy="true" />}>
          <Routes>
            <Route element={<StoreLayout />}>
              <Route path="/" element={<Home />} />
              <Route path="/categoria/:slug" element={<CategoryPage />} />
              <Route path="/buscar" element={<CategoryPage search />} />
              <Route path="/producto/:id" element={<KeyedById>{(id) => <ProductPage key={id} />}</KeyedById>} />
              <Route path="/personalizado" element={<CustomOrder />} />
              <Route path="/cuenta" element={<Account />} />
              <Route path="*" element={<NotFound />} />
            </Route>

            {/* Login del panel en una dirección propia (VITE_PANEL_LOGIN_PATH); /admin/login ya no existe */}
            <Route path={PANEL_LOGIN_PATH} element={<AdminLogin />} />
            <Route
              path="/admin"
              element={
                <RequireAuth>
                  <AdminLayout />
                </RequireAuth>
              }
            >
              <Route index element={<AdminDashboard />} />
              <Route path="productos" element={<ProductsPage />} />
              <Route path="productos/nuevo" element={<AdminProductForm />} />
              <Route
                path="productos/:id/editar"
                element={<KeyedById>{(id) => <AdminProductForm key={id} />}</KeyedById>}
              />
              <Route path="ventas" element={<SalesPage />} />
              <Route path="ventas/nueva" element={<NewSale />} />
              <Route path="ventas/detalle" element={<AdminSalesDetail />} />
              <Route path="entregas" element={<AdminDeliveries />} />
              <Route path="inventario" element={<AdminInventory />} />
              <Route path="accesorios" element={<AdminAccessories />} />
              <Route path="filamentos" element={<AdminFilaments />} />
              <Route path="categorias" element={<AdminCategories />} />
              <Route path="configuracion" element={<RequireAuth adminOnly><AdminSettings /></RequireAuth>} />
              <Route path="usuarios" element={<RequireAuth adminOnly><AdminUsers /></RequireAuth>} />
              <Route path="cuadratura" element={<RequireAuth adminOnly><AdminClosings /></RequireAuth>} />
              <Route path="llaveros" element={<AdminKeychain />} />
              <Route path="qr" element={<RequireAuth adminOnly><AdminQr /></RequireAuth>} />
              <Route path="*" element={<Navigate to="/admin" replace />} />
            </Route>
          </Routes>
          </Suspense>
        </CartProvider>
      </ProductsProvider>
      </CategoriesProvider>
      </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  )
}
