// Motor del diseñador de llaveros: imagen → grilla de colores → piezas 3D (STL).
// Todo se calcula en el navegador. Unidades: milímetros.

export type RGB = [number, number, number]

/** Imagen reducida a una grilla de celdas, cada una con el índice de su color (-1 = transparente). */
export type Quantized = {
  cols: number
  rows: number
  labels: Int16Array
  palette: { rgb: RGB; count: number; border: number }[] // border: celdas en el borde de la imagen (para detectar el fondo)
}

// ── Imagen → grilla ────────────────────────────────────────────────────────────

/** Dibuja la imagen en una grilla de cols × rows (con suavizado opcional) y devuelve sus píxeles. */
export function sampleImage(img: HTMLImageElement, cols: number, rows: number, blurPx: number): ImageData {
  const c = document.createElement('canvas')
  c.width = cols
  c.height = rows
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  if (blurPx > 0) ctx.filter = `blur(${blurPx}px)`
  ctx.drawImage(img, 0, 0, cols, rows)
  return ctx.getImageData(0, 0, cols, rows)
}

// PRNG determinista (mismo resultado cada vez para la misma imagen)
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const dist2 = (a: RGB, b: RGB) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2

/** Reduce la imagen a k colores (k-means) y limpia puntos sueltos. */
export function quantize(data: ImageData, k: number, cleanup: number): Quantized {
  const { width: cols, height: rows, data: px } = data
  const n = cols * rows
  const opaque: number[] = []
  for (let i = 0; i < n; i++) if (px[i * 4 + 3] >= 128) opaque.push(i)
  const labels = new Int16Array(n).fill(-1)
  if (!opaque.length) return { cols, rows, labels, palette: [] }

  const colorOf = (i: number): RGB => [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]
  const rand = rng(opaque.length * 31 + k)
  // Muestra para que sea rápido con imágenes grandes
  const sample = opaque.length > 12000 ? Array.from({ length: 12000 }, () => opaque[Math.floor(rand() * opaque.length)]) : opaque
  const pts = sample.map(colorOf)

  // k-means++
  const centers: RGB[] = [pts[Math.floor(rand() * pts.length)]]
  while (centers.length < k) {
    const d = pts.map((p) => Math.min(...centers.map((c) => dist2(p, c))))
    const total = d.reduce((a, b) => a + b, 0)
    if (total === 0) break
    let r = rand() * total
    let idx = 0
    for (; idx < d.length - 1 && r > d[idx]; idx++) r -= d[idx]
    centers.push(pts[idx])
  }
  for (let iter = 0; iter < 12; iter++) {
    const sum = centers.map(() => [0, 0, 0, 0])
    for (const p of pts) {
      let best = 0
      for (let c = 1; c < centers.length; c++) if (dist2(p, centers[c]) < dist2(p, centers[best])) best = c
      sum[best][0] += p[0]; sum[best][1] += p[1]; sum[best][2] += p[2]; sum[best][3]++
    }
    centers.forEach((_, c) => {
      if (sum[c][3]) centers[c] = [sum[c][0] / sum[c][3], sum[c][1] / sum[c][3], sum[c][2] / sum[c][3]]
    })
  }

  for (const i of opaque) {
    const p = colorOf(i)
    let best = 0
    for (let c = 1; c < centers.length; c++) if (dist2(p, centers[c]) < dist2(p, centers[best])) best = c
    labels[i] = best
  }

  // Limpieza: una celda casi sin vecinos de su mismo color toma el color más común a su alrededor
  for (let pass = 0; pass < cleanup; pass++) {
    const copy = labels.slice()
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x
        const counts = new Map<number, number>()
        let same = 0
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue
          const nx = x + dx, ny = y + dy
          const l = nx < 0 || ny < 0 || nx >= cols || ny >= rows ? -1 : copy[ny * cols + nx]
          if (l === copy[i]) same++
          counts.set(l, (counts.get(l) ?? 0) + 1)
        }
        if (same < 3) {
          let bestL = copy[i], bestC = 0
          counts.forEach((c, l) => { if (c > bestC) { bestC = c; bestL = l } })
          labels[i] = bestL
        }
      }
    }
  }

  // Paleta ordenada por cantidad (los colores vacíos se descartan)
  const stats = centers.map((rgb) => ({ rgb: rgb.map(Math.round) as RGB, count: 0, border: 0 }))
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const l = labels[y * cols + x]
    if (l < 0) continue
    stats[l].count++
    if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) stats[l].border++
  }
  const order = stats.map((s, i) => ({ s, i })).filter((o) => o.s.count > 0).sort((a, b) => b.s.count - a.s.count)
  const remap = new Int16Array(stats.length).fill(-1)
  order.forEach((o, j) => (remap[o.i] = j))
  for (let i = 0; i < n; i++) if (labels[i] >= 0) labels[i] = remap[labels[i]]
  return { cols, rows, labels, palette: order.map((o) => o.s) }
}

/** Índice del color que parece fondo (ocupa la mayor parte del borde de la imagen), o -1. */
export function detectBackground(q: Quantized): number {
  const perimeter = 2 * (q.cols + q.rows) - 4
  let best = -1
  q.palette.forEach((p, i) => {
    if (p.border > perimeter * 0.5 && (best < 0 || p.border > q.palette[best].border)) best = i
  })
  return best
}

// ── Diseño ─────────────────────────────────────────────────────────────────────

/** Un filamento de la impresora: su color y cuánto sobresale lo que se imprime con él (el 1 es la base). */
export type Filament = { color: string; height: number }
export type BaseShape = 'outline' | 'rect' | 'circle'
export type RingPos = 'none' | 'left' | 'center' | 'right'

export type Design = {
  cell: number // mm por celda
  baseThickness: number
  shape: BaseShape
  border: number // mm de base alrededor del dibujo
  corner: number // radio de esquinas (rectángulo)
  fillHoles: boolean
  ring: RingPos
  ringOuter: number // diámetro exterior del aro
  ringHole: number // diámetro del agujero
  filaments: Filament[] // [0] = filamento de la base
  assign: number[] // por cada color de la imagen: índice de filamento, o -1 = no se imprime
}

/** extruder: número de filamento (1 = base) para asignarlo en el laminador. */
export type Part = { name: string; color: string; extruder: number; heights: Float32Array; zOffset: number }

/**
 * Reparte los colores de la imagen entre los filamentos disponibles: junta los tonos parecidos
 * (degradados, brillos, sombras) hasta que alcancen. El fondo queda sin imprimir y su color va a la base.
 */
export function autoAssign(q: Quantized, background: number, slots: number, previous?: Filament[]): { filaments: Filament[]; assign: number[] } {
  const groups = q.palette
    .map((p, i) => ({ members: [i], rgb: p.rgb as RGB, count: p.count }))
    .filter((g) => g.members[0] !== background)
  const merge = (a: number, b: number) => {
    const ga = groups[a], gb = groups[b], total = ga.count + gb.count
    ga.rgb = [0, 1, 2].map((k) => (ga.rgb[k] * ga.count + gb.rgb[k] * gb.count) / total) as RGB
    ga.count = total
    ga.members.push(...gb.members)
    groups.splice(b, 1)
  }
  const closest = () => {
    let best = [0, 1], bestD = Infinity
    for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) {
      const d = dist2(groups[a].rgb, groups[b].rgb)
      if (d < bestD) { bestD = d; best = [a, b] }
    }
    return { pair: best, d: bestD }
  }
  const reliefSlots = Math.max(1, slots - 1)
  // Tonos muy parecidos siempre se juntan; luego, hasta que alcancen los filamentos
  for (let c = closest(); groups.length > 1 && (c.d < 48 ** 2 || groups.length > reliefSlots); c = closest()) merge(c.pair[0], c.pair[1])
  groups.sort((a, b) => b.count - a.count)

  const baseColor = background >= 0 ? rgbToHex(q.palette[background].rgb) : '#f5f5f5'
  const filaments: Filament[] = [{ color: previous?.[0]?.color ?? baseColor, height: previous?.[0]?.height ?? 1 }]
  const spare = ['#222222', '#d62839', '#1f6feb', '#2fb344', '#ffd23f', '#8e44ad', '#ff7a00']
  for (let s = 1; s < slots; s++) {
    const g = slots > 1 ? groups[s - 1] : undefined
    filaments.push({ color: g ? rgbToHex(g.rgb.map(Math.round) as RGB) : spare[(s - 1) % spare.length], height: previous?.[s]?.height ?? 1 })
  }
  const assign = q.palette.map((_, i) => {
    if (i === background) return -1
    if (slots === 1) return 0
    const g = groups.findIndex((gr) => gr.members.includes(i))
    return g < 0 ? -1 : g + 1
  })
  return { filaments, assign }
}
export type Model = { cols: number; rows: number; cell: number; parts: Part[]; size: { x: number; y: number; z: number } }

function disk(mask: { [i: number]: number }, cols: number, rows: number, cx: number, cy: number, r: number, value: number) {
  const r2 = r * r
  for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(rows - 1, Math.ceil(cy + r)); y++) {
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(cols - 1, Math.ceil(cx + r)); x++) {
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r2) mask[y * cols + x] = value
    }
  }
}

/** Arma las piezas (base + una por color con relieve) a partir de la grilla y la configuración. */
export function buildModel(q: Quantized, d: Design): Model | null {
  const c = d.cell
  const borderCells = Math.max(0, Math.round(d.border / c))
  const ringR = d.ring === 'none' ? 0 : d.ringOuter / 2 / c
  const holeR = d.ring === 'none' ? 0 : Math.min(d.ringHole, d.ringOuter - 1) / 2 / c
  const margin = borderCells + Math.ceil(ringR * 2 + holeR) + 3
  const cols = q.cols + margin * 2
  const rows = q.rows + margin * 2
  const n = cols * rows

  // Celdas con relieve (color activo) en la grilla con margen
  const label = new Int16Array(n).fill(-1)
  let minX = cols, minY = rows, maxX = -1, maxY = -1
  for (let y = 0; y < q.rows; y++) for (let x = 0; x < q.cols; x++) {
    const l = q.labels[y * q.cols + x]
    const slot = l < 0 ? -1 : d.assign[l] ?? -1
    if (slot < 0 || !d.filaments[slot]) continue
    const gx = x + margin, gy = y + margin
    label[gy * cols + gx] = slot // desde aquí "label" es el filamento
    minX = Math.min(minX, gx); maxX = Math.max(maxX, gx); minY = Math.min(minY, gy); maxY = Math.max(maxY, gy)
  }
  if (maxX < 0) return null

  // Base
  const base = new Uint8Array(n)
  if (d.shape === 'outline') {
    // Contorno del dibujo engrosado "border" mm
    const r = borderCells + 0.5
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const i = y * cols + x
      if (label[i] < 0) continue
      // solo los bordes del dibujo necesitan el disco
      const edge = label[i - 1] < 0 || label[i + 1] < 0 || label[i - cols] < 0 || label[i + cols] < 0
      if (edge && borderCells > 0) disk(base, cols, rows, x + 0.5, y + 0.5, r, 1)
      else base[i] = 1
    }
    if (d.fillHoles) {
      // Todo lo que no se alcanza desde afuera es un hueco interior: se rellena
      const outside = new Uint8Array(n)
      const stack = [0]
      outside[0] = 1
      while (stack.length) {
        const i = stack.pop()!
        const x = i % cols, y = (i / cols) | 0
        const next = [x > 0 ? i - 1 : -1, x < cols - 1 ? i + 1 : -1, y > 0 ? i - cols : -1, y < rows - 1 ? i + cols : -1]
        for (const j of next) if (j >= 0 && !outside[j] && !base[j]) { outside[j] = 1; stack.push(j) }
      }
      for (let i = 0; i < n; i++) if (!outside[i]) base[i] = 1
    }
  } else if (d.shape === 'rect') {
    const x0 = minX - borderCells, x1 = maxX + borderCells, y0 = minY - borderCells, y1 = maxY + borderCells
    const rad = Math.min(d.corner / c, (x1 - x0 + 1) / 2, (y1 - y0 + 1) / 2)
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = Math.max(x0 + rad - (x + 0.5), 0, x + 0.5 - (x1 + 1 - rad))
      const dy = Math.max(y0 + rad - (y + 0.5), 0, y + 0.5 - (y1 + 1 - rad))
      if (dx * dx + dy * dy <= rad * rad) base[y * cols + x] = 1
    }
  } else {
    const cx = (minX + maxX + 1) / 2, cy = (minY + maxY + 1) / 2
    disk(base, cols, rows, cx, cy, Math.max(maxX - minX + 1, maxY - minY + 1) / 2 + borderCells, 1)
  }

  // Aro para la argolla: pegado arriba de la base, con su agujero
  if (d.ring !== 'none' && ringR > 0) {
    let bx0 = cols, bx1 = -1
    for (let i = 0; i < n; i++) if (base[i]) { const x = i % cols; bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x) }
    const cx = d.ring === 'left' ? bx0 + ringR : d.ring === 'right' ? bx1 + 1 - ringR : (bx0 + bx1 + 1) / 2
    const col = Math.min(cols - 1, Math.max(0, Math.floor(cx)))
    let top = rows
    for (let y = 0; y < rows; y++) if (base[y * cols + col]) { top = y; break }
    const cy = top - holeR - 0.6
    disk(base, cols, rows, cx, cy, ringR, 1)
    disk(base, cols, rows, cx, cy, holeR, 0)
  }

  // Alturas por pieza
  const baseH = new Float32Array(n)
  const layerH = d.filaments.map(() => new Float32Array(n))
  for (let i = 0; i < n; i++) {
    if (!base[i]) continue
    baseH[i] = d.baseThickness
    const s = label[i]
    if (s >= 0 && d.filaments[s].height > 0) layerH[s][i] = d.filaments[s].height
  }

  // Recorte al tamaño real
  let x0 = cols, y0 = rows, x1 = -1, y1 = -1
  for (let i = 0; i < n; i++) if (base[i]) { const x = i % cols, y = (i / cols) | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  const cc = x1 - x0 + 1, rr = y1 - y0 + 1
  const crop = (src: Float32Array) => {
    const out = new Float32Array(cc * rr)
    for (let y = 0; y < rr; y++) out.set(src.subarray((y + y0) * cols + x0, (y + y0) * cols + x0 + cc), y * cc)
    return out
  }

  const parts: Part[] = [{ name: 'base', color: d.filaments[0].color, extruder: 1, heights: crop(baseH), zOffset: 0 }]
  let maxLayer = 0
  d.filaments.forEach((f, s) => {
    if (f.height <= 0) return
    const h = crop(layerH[s])
    if (!h.some((v) => v > 0)) return
    parts.push({ name: `relieve-filamento-${s + 1}`, color: f.color, extruder: s + 1, heights: h, zOffset: d.baseThickness })
    maxLayer = Math.max(maxLayer, f.height)
  })
  return { cols: cc, rows: rr, cell: c, parts, size: { x: cc * c, y: rr * c, z: d.baseThickness + maxLayer } }
}

// ── Malla ──────────────────────────────────────────────────────────────────────

export type Mesh = { positions: Float32Array; indices: Uint32Array }

/**
 * Malla cerrada de un "campo de alturas": cada celda con altura > 0 es una columna desde zOffset.
 * Los costados se parten en cada nivel de altura para que la malla quede bien cerrada (manifold).
 * Ejes: X a la derecha, Y hacia arriba de la imagen, Z hacia arriba.
 */
export function heightfieldMesh(source: Float32Array, cols: number, rows: number, cell: number, zOffset: number): Mesh {
  // Dos celdas que se tocan solo por una esquina dejan una arista "rota": se rellena una celda vecina
  const heights = source.slice()
  for (let pass = 0, changed = true; changed && pass < 6; pass++) {
    changed = false
    for (let y = 0; y < rows - 1; y++) {
      for (let x = 0; x < cols - 1; x++) {
        const ia = y * cols + x, ib = ia + 1, ic = ia + cols, id = ic + 1
        const a = heights[ia], b = heights[ib], c2 = heights[ic], d2 = heights[id]
        if (Math.min(a, d2) > Math.max(b, c2)) { heights[ib] = Math.min(a, d2); changed = true }
        else if (Math.min(b, c2) > Math.max(a, d2)) { heights[ia] = Math.min(b, c2); changed = true }
      }
    }
  }
  const levels = [0, ...Array.from(new Set(Array.from(heights).filter((h) => h > 0))).sort((a, b) => a - b)]
  const levelIdx = new Map(levels.map((h, i) => [h, i]))
  const vmap = new Map<number, number>()
  const pos: number[] = []
  const idx: number[] = []
  const v = (gx: number, gy: number, li: number) => {
    const key = (li * (rows + 1) + gy) * (cols + 1) + gx
    let id = vmap.get(key)
    if (id === undefined) {
      id = pos.length / 3
      vmap.set(key, id)
      pos.push(gx * cell, (rows - gy) * cell, zOffset + levels[li])
    }
    return id
  }
  const quad = (a: number, b: number, c2: number, d2: number) => idx.push(a, b, c2, a, c2, d2)
  const hAt = (x: number, y: number) => (x < 0 || y < 0 || x >= cols || y >= rows ? 0 : heights[y * cols + x])

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const h = heights[y * cols + x]
      if (h <= 0) continue
      const top = levelIdx.get(h)!
      // Arriba (+Z) y abajo (−Z)
      quad(v(x, y, top), v(x, y + 1, top), v(x + 1, y + 1, top), v(x + 1, y, top))
      quad(v(x, y, 0), v(x + 1, y, 0), v(x + 1, y + 1, 0), v(x, y + 1, 0))
      // Costados hacia los vecinos más bajos: [a, b] es la arista vista desde afuera
      const sides: [number, number, number, number, number, number][] = [
        [hAt(x + 1, y), x + 1, y + 1, x + 1, y, 0], // este
        [hAt(x - 1, y), x, y, x, y + 1, 0], // oeste
        [hAt(x, y - 1), x + 1, y, x, y, 0], // norte
        [hAt(x, y + 1), x, y + 1, x + 1, y + 1, 0], // sur
      ]
      for (const [hn, ax, ay, bx, by] of sides) {
        if (hn >= h) continue
        for (let li = hn > 0 ? levelIdx.get(hn)! : 0; li < top; li++) {
          quad(v(ax, ay, li), v(bx, by, li), v(bx, by, li + 1), v(ax, ay, li + 1))
        }
      }
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) }
}

/** STL binario de una o varias mallas. */
export function toStl(meshes: Mesh[]): Blob {
  const triCount = meshes.reduce((a, m) => a + m.indices.length / 3, 0)
  const buf = new ArrayBuffer(84 + triCount * 50)
  const view = new DataView(buf)
  const header = 'Mankers3DN llavero'
  for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i))
  view.setUint32(80, triCount, true)
  let o = 84
  for (const m of meshes) {
    const p = m.positions
    for (let t = 0; t < m.indices.length; t += 3) {
      const a = m.indices[t] * 3, b = m.indices[t + 1] * 3, c = m.indices[t + 2] * 3
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const len = Math.hypot(nx, ny, nz) || 1
      nx /= len; ny /= len; nz /= len
      for (const val of [nx, ny, nz, p[a], p[a + 1], p[a + 2], p[b], p[b + 1], p[b + 2], p[c], p[c + 1], p[c + 2]]) {
        view.setFloat32(o, val, true)
        o += 4
      }
      view.setUint16(o, 0, true)
      o += 2
    }
  }
  return new Blob([buf], { type: 'model/stl' })
}

export const rgbToHex = ([r, g, b]: RGB) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')

// ── 3MF (varias piezas, cada una con su filamento) ──────────────────────────────

const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const num = (v: number) => (Math.round(v * 10000) / 10000).toString()

/**
 * 3MF con un objeto formado por varias partes (base + relieves). Incluye la asignación de filamento
 * de cada parte en el formato de OrcaSlicer / Bambu Studio / Snapmaker Orca (Metadata/model_settings.config).
 * center: dónde queda el llavero en la cama (mm).
 */
export async function to3mf(name: string, parts: { part: Part; mesh: Mesh }[], center: [number, number]): Promise<Blob> {
  const { zipSync, strToU8 } = await import('fflate')
  const assemblyId = parts.length + 1
  const objects = parts.map(({ part, mesh }, i) => {
    const p = mesh.positions
    const verts: string[] = []
    for (let v = 0; v < p.length; v += 3) verts.push(`<vertex x="${num(p[v])}" y="${num(p[v + 1])}" z="${num(p[v + 2])}"/>`)
    const tris: string[] = []
    for (let t = 0; t < mesh.indices.length; t += 3) tris.push(`<triangle v1="${mesh.indices[t]}" v2="${mesh.indices[t + 1]}" v3="${mesh.indices[t + 2]}"/>`)
    return `<object id="${i + 1}" name="${xmlEscape(part.name)}" type="model"><mesh><vertices>${verts.join('')}</vertices><triangles>${tris.join('')}</triangles></mesh></object>`
  })
  // Centrar el conjunto en (0,0) y luego ubicarlo en la cama
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const { mesh } of parts) for (let v = 0; v < mesh.positions.length; v += 3) {
    minX = Math.min(minX, mesh.positions[v]); maxX = Math.max(maxX, mesh.positions[v])
    minY = Math.min(minY, mesh.positions[v + 1]); maxY = Math.max(maxY, mesh.positions[v + 1])
  }
  const tx = center[0] - (minX + maxX) / 2, ty = center[1] - (minY + maxY) / 2
  const components = parts.map((_, i) => `<component objectid="${i + 1}"/>`).join('')
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="es-CL" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
<metadata name="Title">${xmlEscape(name)}</metadata>
<metadata name="Application">Mankers3DN</metadata>
<resources>${objects.join('')}<object id="${assemblyId}" name="${xmlEscape(name)}" type="model"><components>${components}</components></object></resources>
<build><item objectid="${assemblyId}" transform="1 0 0 0 1 0 0 0 1 ${num(tx)} ${num(ty)} 0"/></build>
</model>`
  const settings = `<?xml version="1.0" encoding="UTF-8"?>
<config>
  <object id="${assemblyId}">
    <metadata key="name" value="${xmlEscape(name)}"/>
    <metadata key="extruder" value="1"/>
${parts.map(({ part }, i) => `    <part id="${i + 1}" subtype="normal_part">
      <metadata key="name" value="${xmlEscape(part.name)}"/>
      <metadata key="extruder" value="${part.extruder}"/>
    </part>`).join('\n')}
  </object>
</config>`
  const files = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="text/xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`),
    '3D/3dmodel.model': strToU8(model),
    'Metadata/model_settings.config': strToU8(settings),
  }
  return new Blob([zipSync(files, { level: 6 })], { type: 'model/3mf' })
}
