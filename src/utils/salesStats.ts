// Estadísticas de ventas calculadas en el navegador a partir del listado del período.
//
//   ingreso  = cantidad × precio unitario
//   costo    = cantidad × costo unitario = materia prima (filamento + accesorios), congelada al vender
//              (la luz solo se usa para el precio sugerido del producto, no en las ventas)
//   máquina  = ingreso × % máquina
//   ganancia = ingreso − costo − máquina   (solo de las ventas con costo conocido)

import type { Sale } from '../api/sales'
import { formatPrice } from '../data/catalog'

export type PeriodKey = 'week' | 'lastWeek' | 'month' | 'lastMonth' | 'days30' | 'year' | 'all'

export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'week', label: 'Semana en curso' },
  { key: 'lastWeek', label: 'Semana anterior' },
  { key: 'month', label: 'Este mes' },
  { key: 'lastMonth', label: 'Mes anterior' },
  { key: 'days30', label: 'Últimos 30 días' },
  { key: 'year', label: 'Este año' },
  { key: 'all', label: 'Todo' },
]

/**
 * La semana en curso solo muestra las ventas aún no cerradas en una cuadratura:
 * al cerrar la semana sus contadores vuelven a 0.
 */
export const PENDING_ONLY: Partial<Record<PeriodKey, boolean>> = { week: true }

/** Fecha local como "AAAA-MM-DD" (el formato de <input type="date">). */
export function toInputDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** "AAAA-MM-DD" → 00:00 hora local de ese día (null si no es válida). */
export function fromInputDate(value: string): Date | null {
  const m = /^(d{4})-(d{2})-(d{2})$/.exec(value)
  if (!m) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isNaN(d.getTime()) ? null : d
}

/** Rango [from, to) que incluye ambos días completos, del "desde" al "hasta" (se ordenan si vienen al revés). */
export function customRange(fromValue: string, toValue: string): { from?: Date; to?: Date } {
  let a = fromInputDate(fromValue)
  let b = fromInputDate(toValue)
  if (a && b && a > b) [a, b] = [b, a]
  return {
    from: a ?? undefined,
    to: b ? new Date(b.getFullYear(), b.getMonth(), b.getDate() + 1) : undefined,
  }
}

/** Lunes 00:00 (hora local) de la semana de `now`. */
export function weekStart(now = new Date()): Date {
  const offset = (now.getDay() + 6) % 7 // lunes = 0 … domingo = 6
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset)
}

/** Rango [from, to) en hora local. Las semanas van de lunes a domingo. */
export function periodRange(key: PeriodKey, now = new Date()): { from?: Date; to?: Date } {
  const y = now.getFullYear()
  const m = now.getMonth()
  switch (key) {
    case 'week': {
      const from = weekStart(now)
      return { from, to: new Date(from.getFullYear(), from.getMonth(), from.getDate() + 7) }
    }
    case 'lastWeek': {
      const to = weekStart(now)
      return { from: new Date(to.getFullYear(), to.getMonth(), to.getDate() - 7), to }
    }
    case 'month':
      return { from: new Date(y, m, 1), to: new Date(y, m + 1, 1) }
    case 'lastMonth':
      return { from: new Date(y, m - 1, 1), to: new Date(y, m, 1) }
    case 'days30': {
      const from = new Date(y, m, now.getDate() - 29)
      return { from, to: new Date(y, m, now.getDate() + 1) }
    }
    case 'year':
      return { from: new Date(y, 0, 1), to: new Date(y + 1, 0, 1) }
    case 'all':
      return {}
  }
}

export const saleRevenue = (s: Sale) => s.quantity * s.unitPrice
export const saleReserve = (s: Sale) => (saleRevenue(s) * s.reservePercent) / 100
export const saleProfit = (s: Sale) =>
  s.unitCost === undefined || s.unitCost === null ? null : saleRevenue(s) - s.unitCost * s.quantity - saleReserve(s)

/** Materia prima de la venta (cantidad × costo unitario). null si el producto no tenía costos. */
export const saleCost = (s: Sale) => (s.unitCost === undefined || s.unitCost === null ? null : s.unitCost * s.quantity)

/** Filamento y accesorios por separado (null en ventas antiguas, cuyo costo además incluía la luz). */
export function saleCostParts(s: Sale): { filament: number; accessories: number } | null {
  if (s.unitFilamentCost === undefined && s.unitAccessoriesCost === undefined) return null
  return { filament: (s.unitFilamentCost ?? 0) * s.quantity, accessories: (s.unitAccessoriesCost ?? 0) * s.quantity }
}

export type SalesTotals = {
  count: number
  units: number
  revenue: number
  reserve: number
  profit: number // de las ventas con costo conocido
  cost: number // materia prima de las ventas con costo conocido
  filament: number
  accessories: number
  legacyCost: number // costo de ventas antiguas (sin desglose; incluía la luz)
  withoutCost: number // ventas sin dato de costo
  avgTicket: number
}

export function totals(sales: Sale[]): SalesTotals {
  let units = 0, revenue = 0, reserve = 0, profit = 0, withoutCost = 0
  let cost = 0, filament = 0, accessories = 0, legacyCost = 0
  for (const s of sales) {
    units += s.quantity
    revenue += saleRevenue(s)
    reserve += saleReserve(s)
    const p = saleProfit(s)
    if (p === null) withoutCost++
    else profit += p
    const c = saleCost(s)
    if (c !== null) {
      cost += c
      const parts = saleCostParts(s)
      if (parts) {
        filament += parts.filament
        accessories += parts.accessories
      } else legacyCost += c
    }
  }
  return { count: sales.length, units, revenue, reserve, profit, cost, filament, accessories, legacyCost, withoutCost, avgTicket: sales.length ? revenue / sales.length : 0 }
}

export type Bucket = { key: string; label: string; revenue: number; units: number }

const pad = (n: number) => String(n).padStart(2, '0')
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** Ventas agrupadas por día (rangos de hasta ~2 meses) o por mes, incluyendo los períodos sin ventas. */
export function buckets(sales: Sale[], from?: Date, to?: Date): { unit: 'day' | 'month'; items: Bucket[] } {
  const dates = sales.map((s) => new Date(s.soldAt))
  const start = from ?? (dates.length ? new Date(Math.min(...dates.map(Number))) : new Date())
  const end = to ?? new Date()
  const days = (Number(end) - Number(start)) / 86400000
  const unit = days <= 62 ? 'day' : 'month'

  const keyOf = (d: Date) =>
    unit === 'day' ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
  const map = new Map<string, Bucket>()
  const cursor = unit === 'day' ? new Date(start.getFullYear(), start.getMonth(), start.getDate()) : new Date(start.getFullYear(), start.getMonth(), 1)
  for (let i = 0; cursor < end && i < 400; i++) {
    const label = unit === 'day' ? `${cursor.getDate()} ${MONTHS[cursor.getMonth()]}` : `${MONTHS[cursor.getMonth()]} ${String(cursor.getFullYear()).slice(2)}`
    map.set(keyOf(cursor), { key: keyOf(cursor), label, revenue: 0, units: 0 })
    if (unit === 'day') cursor.setDate(cursor.getDate() + 1)
    else cursor.setMonth(cursor.getMonth() + 1)
  }
  for (const s of sales) {
    const b = map.get(keyOf(new Date(s.soldAt)))
    if (b) {
      b.revenue += saleRevenue(s)
      b.units += s.quantity
    }
  }
  return { unit, items: [...map.values()] }
}

export type ProductRank = { key: string; name: string; units: number; revenue: number; profit: number | null }

/** Productos más vendidos (por ingreso). */
export function topProducts(sales: Sale[], limit = 6): ProductRank[] {
  const map = new Map<string, ProductRank>()
  for (const s of sales) {
    const key = s.productId ?? s.productName
    const r = map.get(key) ?? { key, name: s.productName, units: 0, revenue: 0, profit: 0 }
    r.units += s.quantity
    r.revenue += saleRevenue(s)
    const p = saleProfit(s)
    r.profit = p === null || r.profit === null ? null : r.profit + p
    map.set(key, r)
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue).slice(0, limit)
}

/** Ingreso por canal de venta. */
/** Ingresos y cantidad de ventas agrupados por una clave (método de pago, vendedor…), de mayor a menor. */
export function groupRevenue(sales: Sale[], keyOf: (s: Sale) => string): { key: string; revenue: number; count: number }[] {
  const map = new Map<string, { key: string; revenue: number; count: number }>()
  for (const s of sales) {
    const key = keyOf(s)
    const r = map.get(key) ?? { key, revenue: 0, count: 0 }
    r.revenue += saleRevenue(s)
    r.count++
    map.set(key, r)
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue)
}

export function byChannel(sales: Sale[]): { channel: string; revenue: number; count: number }[] {
  const map = new Map<string, { channel: string; revenue: number; count: number }>()
  for (const s of sales) {
    const channel = s.channel ?? 'Sin canal'
    const r = map.get(channel) ?? { channel, revenue: 0, count: 0 }
    r.revenue += saleRevenue(s)
    r.count++
    map.set(channel, r)
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue)
}

/** Aviso tras registrar una venta (de uno o varios productos). */
export function savedNotice(saved: Sale[]): string {
  const total = saved.reduce((acc, s) => acc + saleRevenue(s), 0)
  if (saved.length === 1) return `Venta registrada: ${saved[0].quantity} × ${saved[0].productName} por ${formatPrice(total)}.`
  const units = saved.reduce((acc, s) => acc + s.quantity, 0)
  return `Venta registrada: ${saved.length} productos (${units} unidades) por ${formatPrice(total)}.`
}
