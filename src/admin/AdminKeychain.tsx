import { useDeferredValue, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import Icon from '../components/Icon'
import KeychainViewer from './keychain/KeychainViewer'
import {
  buildModel,
  detectBackground,
  heightfieldMesh,
  quantize,
  rgbToHex,
  sampleImage,
  toStl,
  type BaseShape,
  type Design,
  type Layer,
  type Quantized,
  type RingPos,
} from './keychain/engine'

// Diseñador de llaveros 3D: se sube una imagen, se separan sus colores y cada uno se vuelve relieve
// sobre una base con aro. Se exporta en STL (una pieza, o una por color para impresoras multicolor).

const MAX_CELLS = 90_000 // límite de celdas para que el navegador responda rápido
const QUALITIES = [
  { cell: 0.4, label: 'Rápida (0,4 mm)' },
  { cell: 0.3, label: 'Normal (0,3 mm)' },
  { cell: 0.2, label: 'Fina (0,2 mm)' },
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

const mm = (n: number) => `${n.toFixed(1).replace('.0', '').replace('.', ',')} mm`
const slug = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'llavero'

function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

/** Número con coma o punto (los inputs devuelven texto). */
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

  // Imagen → colores
  const [width, setWidth] = useState(45)
  const [cellPref, setCellPref] = useState(0.3)
  const [colorCount, setColorCount] = useState(3)
  const [smooth, setSmooth] = useState(1)
  const [cleanup, setCleanup] = useState(1)

  // Diseño
  const [layers, setLayers] = useState<Layer[]>([])
  const [baseThickness, setBaseThickness] = useState(2)
  const [baseColor, setBaseColor] = useState('#f5f5f5')
  const [shape, setShape] = useState<BaseShape>('outline')
  const [border, setBorder] = useState(2)
  const [corner, setCorner] = useState(3)
  const [fillHoles, setFillHoles] = useState(true)
  const [ring, setRing] = useState<RingPos>('center')
  const [ringOuter, setRingOuter] = useState(8)
  const [ringHole, setRingHole] = useState(4)

  const loadFile = (file: File | undefined | null) => {
    if (!file) return
    if (!file.type.startsWith('image/')) return setImgError('El archivo no es una imagen (usa PNG, JPG, WEBP o SVG).')
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      setImg(image)
      setImgName(slug(file.name))
      setImgError('')
    }
    image.onerror = () => setImgError('No se pudo leer la imagen.')
    image.src = url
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
      const k = Math.sqrt((cols * rows) / MAX_CELLS)
      cell = Math.ceil(cell * k * 100) / 100
      cols = Math.max(8, Math.round(width / cell))
      rows = Math.max(8, Math.round((cols * ih) / iw))
    }
    return { cell, cols, rows }
  }, [img, width, cellPref])

  const quantized: Quantized | null = useMemo(() => {
    if (!img || !grid) return null
    return quantize(sampleImage(img, grid.cols, grid.rows, smooth * 0.6), colorCount, cleanup)
  }, [img, grid, colorCount, smooth, cleanup])

  // Al cambiar los colores detectados se reinician las capas (el fondo queda apagado)
  useEffect(() => {
    if (!quantized) return setLayers([])
    const bg = detectBackground(quantized)
    // Los colores más chicos (detalles) quedan más altos para que resalten y cada uno tenga su altura
    let rank = 0
    setLayers(
      quantized.palette.map((p, i) => ({
        enabled: i !== bg,
        height: i === bg ? 1 : Math.round((0.8 + 0.4 * rank++) * 10) / 10,
        color: rgbToHex(p.rgb),
      })),
    )
  }, [quantized])

  const design: Design | null = grid && layers.length === quantized?.palette.length
    ? { cell: grid.cell, baseThickness, baseColor, shape, border, corner, fillHoles, ring, ringOuter, ringHole, layers }
    : null
  const deferredDesign = useDeferredValue(design)
  const model = useMemo(() => (quantized && deferredDesign ? buildModel(quantized, deferredDesign) : null), [quantized, deferredDesign])

  const setLayer = (i: number, patch: Partial<Layer>) => setLayers((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  // Vista 2D de los colores detectados (apagados = cuadriculado)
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
      const layer = l >= 0 ? layers[l] : undefined
      if (!layer || !layer.enabled) continue
      const hex = layer.color
      out.data[i * 4] = parseInt(hex.slice(1, 3), 16)
      out.data[i * 4 + 1] = parseInt(hex.slice(3, 5), 16)
      out.data[i * 4 + 2] = parseInt(hex.slice(5, 7), 16)
      out.data[i * 4 + 3] = 255
    }
    ctx.putImageData(out, 0, 0)
  }, [quantized, layers])

  const exportAll = () => {
    if (!model) return
    const meshes = model.parts.map((p) => heightfieldMesh(p.heights, model.cols, model.rows, model.cell, p.zOffset))
    download(toStl(meshes), `${imgName}.stl`)
  }
  const exportPart = (i: number) => {
    if (!model) return
    const p = model.parts[i]
    download(toStl([heightfieldMesh(p.heights, model.cols, model.rows, model.cell, p.zOffset)]), `${imgName}-${p.name}.stl`)
  }
  const exportParts = () => model?.parts.forEach((_, i) => setTimeout(() => exportPart(i), i * 400))

  // Alturas donde cambiar de filamento si se imprime con una sola boquilla (pausa / M600)
  const colorChanges = useMemo(() => {
    const heights = Array.from(new Set(layers.filter((l) => l.enabled && l.height > 0).map((l) => l.height))).sort((a, b) => a - b)
    const stops = [baseThickness, ...heights.slice(0, -1).map((h) => baseThickness + h)]
    return stops.map((z, i) => ({ z, colors: layers.filter((l) => l.enabled && l.height === heights[i]).map((l) => l.color) }))
  }, [layers, baseThickness])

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
          <p className="muted">Sube una imagen, ajusta colores y relieves, y descarga el STL listo para laminar.</p>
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
          <span className="muted small">También puedes pegarla con Ctrl+V. Funciona mejor con logos o dibujos de pocos colores y fondo liso (PNG con fondo transparente es ideal).</span>
          {imgError && <span className="field-error">{imgError}</span>}
        </div>
      ) : (
        <div className="kc-layout">
          <div className="kc-controls">
            <section className="panel">
              <p className="legend">1. Imagen y tamaño</p>
              <div className="kc-source">
                <img src={img.src} alt="Imagen original" />
                <canvas ref={flat} aria-label="Colores detectados" />
              </div>
              <NumberField label="Ancho de la imagen" value={width} onChange={setWidth} min={15} max={120} step={1} hint="Si apagas el fondo, el llavero queda del tamaño del dibujo (ver medida en la vista 3D)." />
              <div className="qr-grid2">
                <label className="field">
                  <span>Calidad</span>
                  <select value={cellPref} onChange={(e) => setCellPref(Number(e.target.value))}>
                    {QUALITIES.map((q) => <option key={q.cell} value={q.cell}>{q.label}</option>)}
                  </select>
                  {grid && grid.cell !== cellPref && <span className="muted small">Ajustada a {grid.cell} mm por el tamaño.</span>}
                </label>
                <label className="field">
                  <span>Colores a separar</span>
                  <select value={colorCount} onChange={(e) => setColorCount(Number(e.target.value))}>
                    {[2, 3, 4, 5, 6, 8].map((n) => <option key={n} value={n}>{n} colores</option>)}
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
              <p className="legend">2. Colores y relieve</p>
              <p className="muted small kc-help">Cada color de la imagen es una pieza. Apaga el fondo y los colores que no quieras; sube o baja su relieve y elige el filamento con que lo imprimirás.</p>
              <ul className="kc-layers">
                {layers.map((l, i) => (
                  <li key={i} className={`kc-layer ${l.enabled ? '' : 'is-off'}`}>
                    <label className="kc-layer-toggle" title={l.enabled ? 'Quitar este color' : 'Usar este color'}>
                      <input type="checkbox" checked={l.enabled} onChange={(e) => setLayer(i, { enabled: e.target.checked })} />
                      <span className="kc-swatch" style={{ background: quantized ? rgbToHex(quantized.palette[i].rgb) : l.color }} />
                    </label>
                    <span className="kc-layer-info">
                      <strong>Color {i + 1}</strong>
                      <span className="muted small">
                        {quantized && Math.round((quantized.palette[i].count / quantized.labels.filter((x) => x >= 0).length) * 100)}% de la imagen
                        {!l.enabled && ' · no se imprime'}
                      </span>
                    </span>
                    <label className="kc-filament" title="Color del filamento">
                      <input type="color" value={l.color} onChange={(e) => setLayer(i, { color: e.target.value })} disabled={!l.enabled} />
                    </label>
                    <span className="kc-height">
                      <input type="range" min={0.2} max={5} step={0.2} value={l.height} disabled={!l.enabled} onChange={(e) => setLayer(i, { height: Number(e.target.value) })} aria-label={`Relieve del color ${i + 1}`} />
                      <span>{mm(l.height)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="panel">
              <p className="legend">3. Base y aro</p>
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
              <div className="qr-grid2">
                <label className="field qr-color">
                  <span>Color de la base</span>
                  <span><input type="color" value={baseColor} onChange={(e) => setBaseColor(e.target.value)} /> {baseColor}</span>
                </label>
                {shape === 'outline' && (
                  <label className="check qr-logo-check">
                    <input type="checkbox" checked={fillHoles} onChange={(e) => setFillHoles(e.target.checked)} /> Rellenar huecos interiores
                  </label>
                )}
              </div>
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
                {model && (
                  <span className="muted small kc-size">{mm(model.size.x)} × {mm(model.size.y)} × {mm(model.size.z)}</span>
                )}
              </div>
              <KeychainViewer model={model} />
              <p className="muted small">Arrastra para girar · rueda o pellizco para acercar · clic derecho para mover.</p>
              {!model && <p className="field-hint warn">No hay nada para imprimir: activa al menos un color.</p>}
            </section>

            <section className="panel">
              <p className="legend">Descargar</p>
              <button className="btn btn-primary btn-block" disabled={!model} onClick={exportAll}>
                <Icon name="download" size={16} /> STL de una pieza
              </button>
              <p className="muted small">Para impresoras de un color, o para cambiar el filamento con pausas.</p>
              <button className="btn btn-ghost btn-block" disabled={!model} onClick={exportParts}>
                <Icon name="download" size={16} /> Un STL por color ({model?.parts.length ?? 0})
              </button>
              <p className="muted small">Para AMS / MMU: importa todos juntos en el laminador como una pieza con varias partes y asigna un filamento a cada una.</p>
              {model && (
                <ul className="kc-parts">
                  {model.parts.map((p, i) => (
                    <li key={p.name}>
                      <span className="kc-swatch" style={{ background: p.color }} />
                      <span>{i === 0 ? `Base · ${mm(baseThickness)}` : `Relieve ${p.name.replace('color-', '')} · +${mm(layers[Number(p.name.replace('color-', '')) - 1]?.height ?? 0)}`}</span>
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
                  <p className="muted small">Con pausas, todo lo que esté a esa altura cambia de color. Usa alturas distintas por color para separarlos.</p>
                </details>
              )}
            </section>
          </aside>
        </div>
      )}
    </>
  )
}
