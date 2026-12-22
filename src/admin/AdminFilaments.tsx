import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { ApiError } from '../api/client'
import { filamentsApi, statusOf, type Filament, type FilamentInput, type FilamentStatus } from '../api/filaments'
import Icon from '../components/Icon'

const MATERIALS = ['PLA', 'PLA Mate', 'PLA Silk', 'PLA+', 'PETG', 'TPU', 'ABS', 'ASA']

/** Colores rápidos: al tocarlos se llenan el nombre y el color. */
const PRESETS: { name: string; hex: string }[] = [
  { name: 'Negro', hex: '#1c1c1c' },
  { name: 'Blanco', hex: '#f4f4f4' },
  { name: 'Gris', hex: '#9e9e9e' },
  { name: 'Rojo', hex: '#e53935' },
  { name: 'Naranjo', hex: '#fb8c00' },
  { name: 'Amarillo', hex: '#fdd835' },
  { name: 'Verde', hex: '#43a047' },
  { name: 'Azul', hex: '#1e88e5' },
  { name: 'Celeste', hex: '#4fc3f7' },
  { name: 'Morado', hex: '#8e24aa' },
  { name: 'Rosado', hex: '#f06292' },
  { name: 'Café', hex: '#795548' },
  { name: 'Dorado', hex: '#c9a227' },
  { name: 'Plateado', hex: '#b0b7bf' },
  { name: 'Transparente', hex: '#dde7ea' },
]

const STATUS_LABEL: Record<FilamentStatus, string> = { out: 'Agotado', low: 'Por acabarse', ok: 'Con stock' }

type Draft = { material: string; color: string; hex: string; brand: string; spools: string; minSpools: string; note: string }
const EMPTY: Draft = { material: 'PLA', color: '', hex: '#1e88e5', brand: '', spools: '1', minSpools: '1', note: '' }
const draftOf = (f: Filament): Draft => ({
  material: f.material,
  color: f.color,
  hex: f.hex,
  brand: f.brand ?? '',
  spools: String(f.spools),
  minSpools: String(f.minSpools),
  note: f.note ?? '',
})

const rolls = (n: number) => `${n} ${n === 1 ? 'rollo' : 'rollos'}`
const sortList = (l: Filament[]) =>
  [...l].sort((a, b) => a.material.localeCompare(b.material, 'es') || a.color.localeCompare(b.color, 'es') || (a.brand ?? '').localeCompare(b.brand ?? '', 'es'))

// Stock de filamentos: cuántos rollos quedan de cada material y color, y cuáles hay que comprar.
export default function AdminFilaments() {
  const [list, setList] = useState<Filament[] | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  // Formulario: null = cerrado, 'new' = nuevo, número = editando ese filamento
  const [editing, setEditing] = useState<'new' | number | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [query, setQuery] = useState('')
  const [material, setMaterial] = useState('')
  const [status, setStatus] = useState<'' | 'buy'>('')

  useEffect(() => {
    filamentsApi
      .list()
      .then(setList)
      .catch((e) => setError(e instanceof Error ? e.message : 'No se pudieron cargar los filamentos.'))
  }, [])

  const failed = (e: unknown, fallback: string) => {
    setError(e instanceof ApiError ? (Object.values(e.fieldErrors)[0] ?? e.message) : fallback)
  }
  const replace = (f: Filament) => setList((prev) => sortList((prev ?? []).map((x) => (x.id === f.id ? f : x))))

  const all = list ?? []
  const materials = useMemo(() => [...new Set(all.map((f) => f.material))].sort((a, b) => a.localeCompare(b, 'es')), [all])
  const toBuy = all.filter((f) => statusOf(f) !== 'ok')
  const outCount = all.filter((f) => statusOf(f) === 'out').length
  const totalRolls = all.reduce((s, f) => s + f.spools, 0)

  const q = query.trim().toLowerCase()
  const shown = all.filter(
    (f) =>
      (!material || f.material === material) &&
      (status !== 'buy' || statusOf(f) !== 'ok') &&
      (!q || `${f.material} ${f.color} ${f.brand ?? ''} ${f.note ?? ''}`.toLowerCase().includes(q)),
  )
  const groups = useMemo(() => {
    const map = new Map<string, Filament[]>()
    for (const f of shown) map.set(f.material, [...(map.get(f.material) ?? []), f])
    return [...map.entries()]
  }, [shown])

  const openNew = () => {
    setDraft({ ...EMPTY, material: material || EMPTY.material })
    setEditing('new')
    setError('')
    setNotice('')
  }
  const openEdit = (f: Filament) => {
    setDraft(draftOf(f))
    setEditing(f.id)
    setError('')
    setNotice('')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  const close = () => setEditing(null)
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setNotice('')
    if (!draft.material.trim()) return setError('Indica el material (PLA, PETG…).')
    if (!draft.color.trim()) return setError('Escribe el nombre del color.')
    const input: FilamentInput = {
      material: draft.material.trim(),
      color: draft.color.trim(),
      hex: draft.hex,
      brand: draft.brand.trim() || null,
      spools: Math.max(0, Math.round(Number(draft.spools) || 0)),
      minSpools: Math.max(0, Math.round(Number(draft.minSpools) || 0)),
      note: draft.note.trim() || null,
    }
    setSaving(true)
    try {
      if (editing === 'new') {
        const created = await filamentsApi.create(input)
        setList((prev) => sortList([...(prev ?? []), created]))
        setNotice(`Se agregó ${created.material} ${created.color} (${rolls(created.spools)}).`)
      } else if (typeof editing === 'number') {
        const updated = await filamentsApi.update(editing, input)
        replace(updated)
        setNotice(`Se guardó ${updated.material} ${updated.color}.`)
      }
      setEditing(null)
    } catch (err) {
      failed(err, 'No se pudo guardar.')
    } finally {
      setSaving(false)
    }
  }

  const changeStock = async (f: Filament, delta: number, message?: string) => {
    if (!delta) return
    setError('')
    setNotice('')
    setBusyId(f.id)
    try {
      const updated = await filamentsApi.addStock(f.id, delta)
      replace(updated)
      if (message) setNotice(message)
    } catch (err) {
      failed(err, 'No se pudo cambiar el stock.')
    } finally {
      setBusyId(null)
    }
  }

  const onDelete = async (f: Filament) => {
    if (!confirm(`¿Eliminar ${f.material} ${f.color}${f.brand ? ` (${f.brand})` : ''} de la lista?`)) return
    setError('')
    setNotice('')
    setBusyId(f.id)
    try {
      await filamentsApi.remove(f.id)
      setList((prev) => (prev ?? []).filter((x) => x.id !== f.id))
      if (editing === f.id) setEditing(null)
    } catch (err) {
      failed(err, 'No se pudo eliminar.')
    } finally {
      setBusyId(null)
    }
  }

  const copyShopping = async () => {
    const text = toBuy
      .map((f) => `- ${f.material} ${f.color}${f.brand ? ` (${f.brand})` : ''}: ${f.spools === 0 ? 'agotado' : `quedan ${rolls(f.spools)}`}`)
      .join('\n')
    try {
      await navigator.clipboard.writeText(`Filamentos para comprar:\n${text}`)
      setNotice('Lista de compras copiada. Pégala en WhatsApp o donde quieras.')
    } catch {
      setError('No se pudo copiar la lista.')
    }
  }

  const editingFilament = typeof editing === 'number' ? all.find((f) => f.id === editing) : undefined

  return (
    <>
      <div className="admin-title">
        <div>
          <h1>Filamentos</h1>
          <p className="muted">Cuántos rollos quedan de cada material y color. Marca cuando se acaba uno para saber qué comprar.</p>
        </div>
        {editing === null && (
          <button type="button" className="btn btn-primary" onClick={openNew}>
            <Icon name="plus" size={18} /> Agregar filamento
          </button>
        )}
      </div>

      {notice && <div className="alert alert-ok">{notice}</div>}
      {error && <div className="alert">{error}</div>}

      {editing !== null && (
        <form className="panel fil-form" onSubmit={onSubmit} noValidate>
          <div className="fil-form-head">
            <h2 className="legend">{editing === 'new' ? 'Nuevo filamento' : `Editar ${editingFilament?.material ?? ''} ${editingFilament?.color ?? ''}`}</h2>
            <button type="button" className="icon-btn" onClick={close} aria-label="Cerrar">
              <Icon name="close" size={18} />
            </button>
          </div>

          <div className="fil-presets" role="group" aria-label="Colores rápidos">
            {PRESETS.map((p) => (
              <button
                key={p.name}
                type="button"
                className={`fil-preset ${draft.hex === p.hex ? 'is-on' : ''}`}
                style={{ background: p.hex }}
                title={p.name}
                aria-label={p.name}
                onClick={() => set({ hex: p.hex, color: !draft.color.trim() || PRESETS.some((x) => x.name === draft.color) ? p.name : draft.color })}
              />
            ))}
          </div>

          <div className="fil-form-grid">
            <label className="field">
              Material
              <input value={draft.material} list="fil-materials" maxLength={30} onChange={(e) => set({ material: e.target.value })} placeholder="PLA, PETG…" />
              <datalist id="fil-materials">
                {[...new Set([...MATERIALS, ...materials])].map((m) => <option key={m} value={m} />)}
              </datalist>
            </label>
            <label className="field">
              Color
              <span className="fil-color-input">
                <input type="color" value={draft.hex} onChange={(e) => set({ hex: e.target.value })} aria-label="Elegir color" />
                <input value={draft.color} maxLength={60} onChange={(e) => set({ color: e.target.value })} placeholder="Ej: Rojo fuego" />
              </span>
            </label>
            <label className="field">
              <span>Marca <span className="muted small">(opcional)</span></span>
              <input value={draft.brand} maxLength={60} onChange={(e) => set({ brand: e.target.value })} placeholder="Ej: Sunlu, eSun…" />
            </label>
            <label className="field">
              Rollos
              <input type="number" min={0} step={1} inputMode="numeric" value={draft.spools} onChange={(e) => set({ spools: e.target.value })} />
            </label>
            <label className="field">
              <span>Avisar con <span className="muted small">(rollos o menos)</span></span>
              <input type="number" min={0} step={1} inputMode="numeric" value={draft.minSpools} onChange={(e) => set({ minSpools: e.target.value })} />
            </label>
            <label className="field fil-form-note">
              <span>Nota <span className="muted small">(opcional)</span></span>
              <input value={draft.note} maxLength={300} onChange={(e) => set({ note: e.target.value })} placeholder="Ej: 1,75 mm · el abierto está por la mitad" />
            </label>
          </div>

          <div className="fil-form-actions">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              <Icon name="check" size={18} /> {saving ? 'Guardando…' : editing === 'new' ? 'Agregar' : 'Guardar'}
            </button>
            <button type="button" className="btn btn-ghost" onClick={close}>Cancelar</button>
          </div>
        </form>
      )}

      {list && list.length > 0 && (
        <div className="admin-stats">
          <div><strong>{all.length}</strong><span>{all.length === 1 ? 'color' : 'colores'} registrados</span></div>
          <div><strong>{totalRolls}</strong><span>rollos en total</span></div>
          <div><strong className={toBuy.length - outCount ? 'fil-warn' : ''}>{toBuy.length - outCount}</strong><span>por acabarse</span></div>
          <div><strong className={outCount ? 'fil-out' : ''}>{outCount}</strong><span>{outCount === 1 ? 'agotado' : 'agotados'}</span></div>
        </div>
      )}

      {toBuy.length > 0 && (
        <section className="panel fil-buy">
          <div className="fil-buy-head">
            <h2 className="legend"><Icon name="cart" size={18} /> Para comprar</h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={copyShopping}>Copiar lista</button>
          </div>
          <ul className="fil-buy-list">
            {toBuy.map((f) => (
              <li key={f.id} className={`fil-tag is-${statusOf(f)}`}>
                <span className="fil-dot" style={{ background: f.hex }} />
                {f.material} {f.color}
                {f.brand && <span className="muted"> · {f.brand}</span>}
                <span className="fil-tag-state">{f.spools === 0 ? 'agotado' : `quedan ${f.spools}`}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="panel">
        {!list ? (
          <p className="muted small">Cargando…</p>
        ) : list.length === 0 ? (
          <div className="empty">
            <Icon name="palette" size={36} />
            <p className="muted">Aún no registras filamentos. Agrega el primero con su color y cuántos rollos tienes.</p>
            {editing === null && (
              <button type="button" className="btn btn-primary" onClick={openNew}>
                <Icon name="plus" size={18} /> Agregar filamento
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="fil-filters">
              <input type="search" className="fil-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar color, marca…" aria-label="Buscar filamento" />
              <div className="chips" role="group" aria-label="Material">
                <button type="button" className={`chip sm ${!material ? 'active' : ''}`} onClick={() => setMaterial('')}>Todos</button>
                {materials.map((m) => (
                  <button key={m} type="button" className={`chip sm ${material === m ? 'active' : ''}`} onClick={() => setMaterial(material === m ? '' : m)}>{m}</button>
                ))}
                <button type="button" className={`chip sm ${status === 'buy' ? 'active' : ''}`} onClick={() => setStatus(status === 'buy' ? '' : 'buy')}>
                  Solo por comprar
                </button>
              </div>
            </div>

            {groups.length === 0 && <p className="muted small">Ningún filamento coincide con el filtro.</p>}
            {groups.map(([mat, items]) => (
              <div key={mat} className="fil-group">
                <h3 className="fil-group-title">
                  {mat} <span className="muted small">· {items.length} {items.length === 1 ? 'color' : 'colores'} · {rolls(items.reduce((s, f) => s + f.spools, 0))}</span>
                </h3>
                <ul className="fil-grid">
                  {items.map((f) => {
                    const st = statusOf(f)
                    const busy = busyId === f.id
                    return (
                      <li key={f.id} className={`fil-card is-${st}`}>
                        <div className="fil-card-top">
                          <span className="fil-spool" style={{ background: f.hex }} aria-hidden="true" />
                          <div className="fil-card-name">
                            <strong>{f.color}</strong>
                            <span className="muted small">{f.brand || 'Sin marca'}</span>
                          </div>
                          <span className={`fil-badge is-${st}`}>{STATUS_LABEL[st]}</span>
                        </div>

                        <div className="fil-stock">
                          <button type="button" className="icon-btn" disabled={busy || f.spools <= 0} onClick={() => changeStock(f, -1)} aria-label={`Usar un rollo de ${f.color}`} title="Quitar un rollo">
                            <Icon name="minus" size={16} />
                          </button>
                          <span className="fil-stock-n"><strong>{f.spools}</strong> <span className="muted small">{f.spools === 1 ? 'rollo' : 'rollos'}</span></span>
                          <button type="button" className="icon-btn" disabled={busy} onClick={() => changeStock(f, 1)} aria-label={`Sumar un rollo de ${f.color}`} title="Sumar un rollo">
                            <Icon name="plus" size={16} />
                          </button>
                        </div>
                        {f.note && <p className="muted small fil-note">{f.note}</p>}

                        <div className="fil-card-actions">
                          {f.spools > 0 ? (
                            <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => changeStock(f, -f.spools, `${f.material} ${f.color} quedó como agotado.`)}>
                              Se acabó
                            </button>
                          ) : (
                            <span className="muted small">Aviso con {f.minSpools} o menos</span>
                          )}
                          <span className="fil-card-icons">
                            <button type="button" className="icon-btn sm" disabled={busy} onClick={() => openEdit(f)} title="Editar" aria-label={`Editar ${f.color}`}>
                              <Icon name="edit" size={16} />
                            </button>
                            <button type="button" className="icon-btn sm danger" disabled={busy} onClick={() => onDelete(f)} title="Eliminar" aria-label={`Eliminar ${f.color}`}>
                              <Icon name="trash" size={16} />
                            </button>
                          </span>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          </>
        )}
      </section>
    </>
  )
}
