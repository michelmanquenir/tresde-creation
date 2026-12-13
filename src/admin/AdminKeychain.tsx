import { useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import Icon from '../components/Icon'
import KeychainViewer from './keychain/KeychainViewer'
import {
  autoAssign,
  buildModel,
  detectBackground,
  heightfieldMesh,
  quantize,
  rgbToHex,
  sampleImage,
  to3mf,
  toStl,
  type BaseShape,
  type Design,
  type Filament,
  type Quantized,
  type RingPos,
} from './keychain/engine'

// Diseñador de llaveros 3D: se sube una imagen, sus colores se reparten entre los filamentos de la
// impresora (ej. Snapmaker U1: 4) y cada filamento es una pieza con relieve sobre la base con aro.
// Se exporta en 3MF (piezas con su filamento asignado) o STL.

const MAX_CELLS = 90_000 // límite de celdas para que el navegador responda rápido
const BED_CENTER: [number, number] = [135, 135] // centro de la cama de la Snapmaker U1 (270 × 270 mm)
const QUALITIES = [
  { cell: 0.4, label: 'Rápida (0,4 mm)' },
  { cell: 0.3, label: 'Normal (0,3 mm)' },
  { cell: 0.2, label: 'Fina (0,2 mm)' },
]
const SLOT_OPTIONS = [
  { n: 1, label: '1 (un solo color)' },
  { n: 2, label: '2' },
  { n: 3, label: '3' },
  { n: 4, label: '4 (Snapmaker U1, AMS)' },
  { n: 5, label: '5' },
  { n: 6, label: '6' },
  { n: 8, label: '8' },
]
const SHAPES: { key: BaseShape; label: string }[] = [
  { key: 'outline', label: 'Contorno' },
  { key: 'rect', label: 'Rectángulo' },
  { key: 'circle', label: 'Círculo' },
]
const RINGS: { key: RingPos; label: string }[] = [
  { key: 'left', label: 'Izquierda' },
  { key: 'center', label: 'Centro' },
  { key: 'right', label: 'Derecha' },
  { key: 'none', label: 'Sin aro' },
]

const mm = (n: number) => `${(Math.round(n * 10) / 10).toString().replace('.', ',')} mm`
const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'llavero'

function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

/** Deslizador + número (con unidad). */
function NumberField({ label, value, onChange, min, max, step, suffix = 'mm', hint }: {
  label: string; value: number; onChange: (v: number) => void; min: number; max: number; step: number; suffix?: string; hint?: string
}) {
  return (
    <label className="field kc-num">
      <span>{label}</span>
      <span className="kc-num-row">
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
        <span className="kc-num-input">
          <input type="number" min={min} max={max} step={step} value={value} onChange={(e) => {
            const v = Number(e.target.value)
            if (!Number.isNaN(v)) onChange(Math.min(max, Math.max(min, v)))
          }} />
          {suffix}
        </span>
      </span>
      {hint && <span className="muted small">{hint}</span>}
    </label>
  )
}

export default function AdminKeychain() {
  const [img, setImg] = useState<HTMLImageElement | null>(null)
  const [imgName, setImgName] = useState('llavero')
  const [imgError, setImgError] = useState('')
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  // Imagen → tonos
  const [width, setWidth] = useState(45)
  const [cellPref, setCellPref] = useState(0.3)
  const [toneCount, setToneCount] = useState(6)
  const [smooth, setSmooth] = useState(1)
  const [cleanup, setCleanup] = useState(1)

  // Filamentos y asignación de tonos
  const [slots, setSlots] = useState(4)
  const [filaments, setFilaments] = useState<Filament[]>([])
  const [assign, setAssign] = useState<number[]>([])

  // Base y aro
  const [baseThickness, setBaseThickness] = useState(2)
  const [shape, setShape] = useState<BaseShape>('outline')
  const [border, setBorder] = useState(2)
  const [corner, setCorner] = useState(3)
  const [fillHoles, setFillHoles] = useState(true)
  const [ring, setRing] = useState<RingPos>('center')
  const [ringOuter, setRingOuter] = useState(8)
  const [ringHole, setRingHole] = useState(4)
  const [exporting, setExporting] = useState(false)

  const loadFile = (file: File | undefined | null) => {
    if (!file) return
    if (!file.type.startsWith('image/')) return setImgError('El archivo no es una imagen (usa PNG, JPG, WEBP o SVG).')
    const image = new Image()
    image.onload = () => {
      setImg(image)
      setImgName(slug(file.name))
      setImgError('')
    }
    image.onerror = () => setImgError('No se pudo leer la imagen.')
    image.src = URL.createObjectURL(file)
  }

  // Pegar una imagen con Ctrl+V
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/'))
      if (file) loadFile(file)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  // Grilla: ancho en mm / tamaño de celda (con tope de celdas)
  const grid = useMemo(() => {
    if (!img) return null
    const iw = img.naturalWidth || 512, ih = img.naturalHeight || 512
    let cell = cellPref
    let cols = Math.max(8, Math.round(width / cell))
    let rows = Math.max(8, Math.round((cols * ih) / iw))
    if (cols * rows > MAX_CELLS) {
      cell = Math.ceil(cell * Math.sqrt((cols * rows) / MAX_CELLS) * 100) / 100
      cols = Math.max(8, Math.round(width / cell))
      rows = Math.max(8, Math.round((cols * ih) / iw))
    }
    return { cell, cols, rows }
  }, [img, width, cellPref])

  const quantized: Quantized | null = useMemo(() => {
    if (!img || !grid) return null
    return quantize(sampleImage(img, grid.cols, grid.rows, smooth * 0.6), toneCount, cleanup)
  }, [img, grid, toneCount, smooth, cleanup])

  const background = useMemo(() => (quantized ? detectBackground(quantized) : -1), [quantized])

  // Reparto automático de tonos en filamentos (al cargar, al cambiar tonos o cantidad de filamentos)
  const redistribute = () => {
    if (!quantized) return
    const r = autoAssign(quantized, background, slots, filaments)
    setFilaments(r.filaments)
    setAssign(r.assign)
  }
  useEffect(() => {
    if (!quantized) {
      setFilaments([])
      setAssign([])
      return
    }
    redistribute()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quantized, background, slots])

  const design: Design | null =
    grid && quantized && assign.length === quantized.palette.length && filaments.length === slots
      ? { cell: grid.cell, baseThickness, shape, border, corner, fillHoles, ring, ringOuter, ringHole, filaments, assign }
      : null
  const deferredDesign = useDeferredValue(design)
  const model = useMemo(() => (quantized && deferredDesign ? buildModel(quantized, deferredDesign) : null), [quantized, deferredDesign])

  const setFilament = (i: number, patch: Partial<Filament>) => setFilaments((prev) => prev.map((f, j) => (j === i ? { ...f, ...patch } : f)))
  const setTone = (tone: number, slot: number) => setAssign((prev) => prev.map((s, i) => (i === tone ? slot : s)))

  const totalOpaque = quantized ? quantized.labels.reduce((acc, l) => acc + (l >= 0 ? 1 : 0), 0) : 0
  const tonesPerSlot = (s: number) => assign.filter((a) => a === s).length

  // Vista 2D: cada tono pintado con el color de su filamento (sin imprimir = cuadriculado)
  const flat = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = flat.current
    if (!c || !quantized) return
    c.width = quantized.cols
    c.height = quantized.rows
    const ctx = c.getContext('2d')!
    const out = ctx.createImageData(quantized.cols, quantized.rows)
    for (let i = 0; i < quantized.labels.length; i++) {
      const l = quantized.labels[i]
      const f = l >= 0 && assign[l] >= 0 ? filaments[assign[l]] : undefined
      if (!f) continue
      out.data[i * 4] = parseInt(f.color.slice(1, 3), 16)
      out.data[i * 4 + 1] = parseInt(f.color.slice(3, 5), 16)
      out.data[i * 4 + 2] = parseInt(f.color.slice(5, 7), 16)
      out.data[i * 4 + 3] = 255
    }
    ctx.putImageData(out, 0, 0)
  }, [quantized, assign, filaments])

  const meshesOf = () => model!.parts.map((part) => ({ part, mesh: heightfieldMesh(part.heights, model!.cols, model!.rows, model!.cell, part.zOffset) }))

  const export3mf = async () => {
    if (!model) return
    setExporting(true)
    try {
      download(await to3mf(imgName, meshesOf(), BED_CENTER), `${imgName}.3mf`)
    } finally {
      setExporting(false)
    }
  }
  const exportStl = () => model && download(toStl(meshesOf().map((m) => m.mesh)), `${imgName}.stl`)
  const exportPart = (i: number) => {
    if (!model) return
    const p = model.parts[i]
    download(toStl([heightfieldMesh(p.heights, model.cols, model.rows, model.cell, p.zOffset)]), `${imgName}-${p.name}.stl`)
  }
  const exportParts = () => model?.parts.forEach((_, i) => setTimeout(() => exportPart(i), i * 400))

  // Una sola boquilla: alturas donde pausar y cambiar filamento
  const colorChanges = useMemo(() => {
    const used = filaments.map((f, s) => ({ f, s })).filter(({ s }) => model?.parts.some((p) => p.extruder === s + 1 && p.name !== 'base'))
    const heights = Array.from(new Set(used.map(({ f }) => f.height))).sort((a, b) => a - b)
    return heights.map((h, i) => ({
      z: baseThickness + (i === 0 ? 0 : heights[i - 1]),
      colors: used.filter(({ f }) => f.height === h).map(({ f }) => f.color),
    }))
  }, [filaments, model, baseThickness])

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragging(false)
    loadFile(e.dataTransfer.files?.[0])
  }

  return (
    <>
      <div className="admin-title">
        <div>
          <h1>Diseñador de llaveros 3D</h1>
          <p className="muted">Sube una imagen, reparte sus colores en tus filamentos y descarga el 3MF o STL listo para laminar.</p>
        </div>
        {img && (
          <button className="btn btn-ghost" onClick={() => fileInput.current?.click()}>
            <Icon name="upload" size={16} /> Cambiar imagen
          </button>
        )}
      </div>
      <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => { loadFile(e.target.files?.[0]); e.target.value = '' }} />

      {!img ? (
        <div
          className={`kc-drop ${dragging ? 'is-drag' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onClick={() => fileInput.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && fileInput.current?.click()}
        >
          <Icon name="upload" size={36} />
          <strong>Arrastra una imagen aquí o haz clic para elegirla</strong>
          <span className="muted small">También puedes pegarla con Ctrl+V. Funciona mejor con logos o dibujos de colores definidos y fondo liso (PNG con fondo transparente es ideal).</span>
          {imgError && <span className="field-error">{imgError}</span>}
        </div>
      ) : (
        <div className="kc-layout">
          <div className="kc-controls">
            <section className="panel">
              <p className="legend">1. Imagen y tamaño</p>
              <div className="kc-source">
                <figure><img src={img.src} alt="Imagen original" /><figcaption className="muted small">Original</figcaption></figure>
                <figure><canvas ref={flat} aria-label="Cómo se imprimirá" /><figcaption className="muted small">Con tus filamentos</figcaption></figure>
              </div>
              <NumberField label="Ancho de la imagen" value={width} onChange={setWidth} min={15} max={120} step={1} hint="Sin el fondo, el llavero queda del tamaño del dibujo (la medida final está sobre la vista 3D)." />
              <div className="qr-grid2">
                <label className="field">
                  <span>Calidad</span>
                  <select value={cellPref} onChange={(e) => setCellPref(Number(e.target.value))}>
                    {QUALITIES.map((q) => <option key={q.cell} value={q.cell}>{q.label}</option>)}
                  </select>
                  {grid && grid.cell !== cellPref && <span className="muted small">Ajustada a {grid.cell} mm por el tamaño.</span>}
                </label>
                <label className="field">
                  <span>Tonos a detectar</span>
                  <select value={toneCount} onChange={(e) => setToneCount(Number(e.target.value))}>
                    {[2, 3, 4, 5, 6, 8, 10].map((n) => <option key={n} value={n}>{n} tonos</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>Suavizar bordes</span>
                  <select value={smooth} onChange={(e) => setSmooth(Number(e.target.value))}>
                    <option value={0}>No</option>
                    <option value={1}>Poco</option>
                    <option value={2}>Medio</option>
                    <option value={4}>Mucho</option>
                  </select>
                </label>
                <label className="field">
                  <span>Limpiar puntos sueltos</span>
                  <select value={cleanup} onChange={(e) => setCleanup(Number(e.target.value))}>
                    <option value={0}>No</option>
                    <option value={1}>Normal</option>
                    <option value={3}>Fuerte</option>
                  </select>
                </label>
              </div>
            </section>

            <section className="panel">
              <div className="kc-section-head">
                <p className="legend">2. Filamentos</p>
                <label className="kc-slots">
                  <span className="muted small">Tu impresora usa</span>
                  <select value={slots} onChange={(e) => setSlots(Number(e.target.value))} aria-label="Cantidad de filamentos">
                    {SLOT_OPTIONS.map((o) => <option key={o.n} value={o.n}>{o.label}</option>)}
                  </select>
                </label>
              </div>
              <p className="muted small kc-help">Cada filamento es una pieza. El 1 es la base; lo que asignes a los demás queda en relieve sobre ella, a la altura que elijas.</p>
              <ul className="kc-filaments">
                {filaments.map((f, s) => (
                  <li key={s} className={`kc-filament-row ${s > 0 && !tonesPerSlot(s) ? 'is-unused' : ''}`}>
                    <span className="kc-slot-num">{s + 1}</span>
                    <label className="kc-filament" title="Color del filamento">
                      <input type="color" value={f.color} onChange={(e) => setFilament(s, { color: e.target.value })} />
                    </label>
                    <span className="kc-layer-info">
                      <strong>{s === 0 ? 'Base' : `Filamento ${s + 1}`}</strong>
                      <span className="muted small">
                        {s === 0
                          ? tonesPerSlot(0) ? `${tonesPerSlot(0)} ${tonesPerSlot(0) === 1 ? 'tono' : 'tonos'} en relieve` : `${mm(baseThickness)} de grosor`
                          : tonesPerSlot(s) ? `${tonesPerSlot(s)} ${tonesPerSlot(s) === 1 ? 'tono' : 'tonos'}` : 'sin uso'}
                      </span>
                    </span>
                    {(s > 0 || tonesPerSlot(0) > 0) && (
                      <span className="kc-height" title="Cuánto sobresale sobre la base">
                        <input type="range" min={0.2} max={5} step={0.2} value={f.height} onChange={(e) => setFilament(s, { height: Number(e.target.value) })} aria-label={`Relieve del filamento ${s + 1}`} />
                        <span>+{mm(f.height)}</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            <section className="panel">
              <div className="kc-section-head">
                <p className="legend">3. Colores de la imagen</p>
                <button type="button" className="btn btn-ghost btn-sm" onClick={redistribute}>Repartir automático</button>
              </div>
              <p className="muted small kc-help">Los degradados y brillos se separan en varios tonos: asigna los parecidos al mismo filamento para que queden a la misma altura.</p>
              <ul className="kc-tones">
                {quantized?.palette.map((p, i) => {
                  const slot = assign[i] ?? -1
                  return (
                    <li key={i} className={`kc-tone ${slot < 0 ? 'is-off' : ''}`}>
                      <span className="kc-swatch" style={{ background: rgbToHex(p.rgb) }} title={rgbToHex(p.rgb)} />
                      <span className="kc-layer-info">
                        <strong>Tono {i + 1}{i === background ? ' · fondo' : ''}</strong>
                        <span className="muted small">{Math.max(1, Math.round((p.count / Math.max(1, totalOpaque)) * 100))}% de la imagen</span>
                      </span>
                      <span className="kc-arrow" aria-hidden="true">→</span>
                      <span className="kc-assign">
                        <span className="kc-swatch sm" style={{ background: slot >= 0 ? filaments[slot]?.color : 'transparent' }} />
                        <select value={slot} onChange={(e) => setTone(i, Number(e.target.value))} aria-label={`Filamento del tono ${i + 1}`}>
                          <option value={-1}>No imprimir</option>
                          {filaments.map((_, s) => <option key={s} value={s}>{s === 0 ? '1 · Base (en relieve)' : `Filamento ${s + 1}`}</option>)}
                        </select>
                      </span>
                    </li>
                  )
                })}
              </ul>
            </section>

            <section className="panel">
              <p className="legend">4. Base y aro</p>
              <div className="field">
                <span>Forma de la base</span>
                <div className="chips" role="radiogroup">
                  {SHAPES.map((s) => (
                    <button key={s.key} type="button" role="radio" aria-checked={shape === s.key} className={`chip sm ${shape === s.key ? 'active' : ''}`} onClick={() => setShape(s.key)}>{s.label}</button>
                  ))}
                </div>
              </div>
              <NumberField label="Grosor de la base" value={baseThickness} onChange={setBaseThickness} min={0.8} max={6} step={0.2} />
              <NumberField label="Borde alrededor del dibujo" value={border} onChange={setBorder} min={0} max={8} step={0.5} />
              {shape === 'rect' && <NumberField label="Redondeo de esquinas" value={corner} onChange={setCorner} min={0} max={15} step={0.5} />}
              {shape === 'outline' && (
                <label className="check">
                  <input type="checkbox" checked={fillHoles} onChange={(e) => setFillHoles(e.target.checked)} /> Rellenar huecos interiores
                </label>
              )}
              <div className="field">
                <span>Aro para la argolla</span>
                <div className="chips" role="radiogroup">
                  {RINGS.map((r) => (
                    <button key={r.key} type="button" role="radio" aria-checked={ring === r.key} className={`chip sm ${ring === r.key ? 'active' : ''}`} onClick={() => setRing(r.key)}>{r.label}</button>
                  ))}
                </div>
              </div>
              {ring !== 'none' && (
                <div className="qr-grid2">
                  <NumberField label="Diámetro del aro" value={ringOuter} onChange={(v) => { setRingOuter(v); if (ringHole > v - 2) setRingHole(Math.max(2, v - 2)) }} min={5} max={16} step={0.5} />
                  <NumberField label="Agujero" value={ringHole} onChange={(v) => setRingHole(Math.min(v, ringOuter - 2))} min={2} max={12} step={0.5} />
                </div>
              )}
            </section>
          </div>

          <aside className="kc-preview">
            <section className="panel">
              <div className="kc-preview-head">
                <p className="legend">Vista 3D</p>
                {model && <span className="muted small kc-size">{mm(model.size.x)} × {mm(model.size.y)} × {mm(model.size.z)}</span>}
              </div>
              <KeychainViewer model={model} />
              <p className="muted small">Arrastra para girar · rueda o pellizco para acercar · clic derecho para mover.</p>
              {!model && <p className="field-hint warn">No hay nada para imprimir: asigna al menos un tono a un filamento.</p>}
            </section>

            <section className="panel">
              <p className="legend">Descargar</p>
              <button className="btn btn-primary btn-block" disabled={!model || exporting} onClick={export3mf}>
                <Icon name="download" size={16} /> {exporting ? 'Generando…' : '3MF multicolor'}
              </button>
              <p className="muted small">Recomendado para la Snapmaker U1 (o AMS / MMU): una pieza con {model?.parts.length ?? 0} partes y cada una con su filamento (1 a {slots}). Ábrelo en Snapmaker Orca u OrcaSlicer y revisa que los colores de los filamentos coincidan.</p>
              <div className="kc-export-row">
                <button className="btn btn-ghost btn-sm" disabled={!model} onClick={exportStl}>
                  <Icon name="download" size={14} /> STL de una pieza
                </button>
                <button className="btn btn-ghost btn-sm" disabled={!model} onClick={exportParts}>
                  <Icon name="download" size={14} /> Un STL por parte
                </button>
              </div>
              {model && (
                <ul className="kc-parts">
                  {model.parts.map((p, i) => (
                    <li key={p.name}>
                      <span className="kc-swatch sm" style={{ background: p.color }} />
                      <span>{i === 0 ? `Base · ${mm(baseThickness)}` : `Relieve · filamento ${p.extruder} · +${mm(filaments[p.extruder - 1]?.height ?? 0)}`}</span>
                      <button type="button" className="price-reset" onClick={() => exportPart(i)}>STL</button>
                    </li>
                  ))}
                </ul>
              )}
              {model && colorChanges.length > 0 && (
                <details className="kc-changes">
                  <summary>¿Una sola boquilla? Cambios de filamento</summary>
                  <ol>
                    {colorChanges.map((c, i) => (
                      <li key={i}>
                        Pausa en <strong>{mm(c.z)}</strong> → carga {c.colors.map((col) => <span key={col} className="kc-swatch sm" style={{ background: col }} />)}
                      </li>
                    ))}
                  </ol>
                  <p className="muted small">Con pausas, todo lo que esté a esa altura cambia de color. Usa alturas distintas por filamento para separarlos.</p>
                </details>
              )}
            </section>
          </aside>
        </div>
      )}
    </>
  )
}
