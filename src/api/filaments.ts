import { api } from './client'

/** Filamento en bodega: material + color (+ marca) y los rollos que quedan. */
export type Filament = {
  id: number
  material: string
  color: string
  hex: string // #rrggbb
  brand?: string | null
  spools: number // rollos que quedan (0 = agotado)
  minSpools: number // con esta cantidad o menos está "por acabarse"
  note?: string | null
  updatedAt: string
}

export type FilamentInput = Omit<Filament, 'id' | 'updatedAt'>

export type FilamentStatus = 'out' | 'low' | 'ok'

export const statusOf = (f: Filament): FilamentStatus => (f.spools <= 0 ? 'out' : f.spools <= f.minSpools ? 'low' : 'ok')

export const filamentsApi = {
  list: () => api<Filament[]>('/api/admin/filaments', { auth: true }),
  create: (input: FilamentInput) => api<Filament>('/api/admin/filaments', { method: 'POST', body: input, auth: true }),
  update: (id: number, input: FilamentInput) =>
    api<Filament>(`/api/admin/filaments/${id}`, { method: 'PUT', body: input, auth: true }),
  /** Suma (o resta, si delta es negativo) rollos. */
  addStock: (id: number, delta: number) =>
    api<Filament>(`/api/admin/filaments/${id}/stock`, { method: 'POST', body: { delta }, auth: true }),
  remove: (id: number) => api<void>(`/api/admin/filaments/${id}`, { method: 'DELETE', auth: true }),
}
