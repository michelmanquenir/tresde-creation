import { useEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { STORE_NAME, formatPrice, type Product } from '../data/catalog'
import { adminApi } from '../api/products'
import { useCategories } from '../context/CategoriesContext'
import Icon from '../components/Icon'
import ProductImage from '../components/ProductImage'

// Generador de códigos QR (solo administrador): enlaces a la tienda, productos, categorías,
// WhatsApp, Wi-Fi o texto libre. Se descarga en PNG/SVG o se imprime en hoja de etiquetas.

type Kind = 'store' | 'product' | 'category' | 'url' | 'whatsapp' | 'wifi' | 'text'
type Ecl = 'L' | 'M' | 'Q' | 'H'
type Style = 'square' | 'dots'

const KINDS: { key: Kind; label: string; icon: string }[] = [
  { key: 'store', label: 'Tienda', icon: 'home' },
  { key: 'product', label: 'Producto', icon: 'layers' },
  { key: 'category', label: 'Categoría', icon: 'figure' },
  { key: 'url', label: 'Enlace', icon: 'link' },
  { key: 'whatsapp', label: 'WhatsApp', icon: 'chat' },
  { key: 'wifi', label: 'Wi-Fi', icon: 'wifi' },
  { key: 'text', label: 'Texto', icon: 'note' },
]

const LOGO_SRC = '/brand/icon-512.png'
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Link escrito a mano: "instagram.com/x" se completa con https://; con esquema (https:, mailto:, tel:) queda igual
const hasScheme = (v: string) => /^[a-z][a-z0-9+.-]*:/i.test(v)
const looksLikeDomain = (v: string) => /^[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(v)
function normalizeLink(raw: string) {
  const v = raw.trim()
  if (!v || hasScheme(v)) return v
  return looksLikeDomain(v) ? `https://${v}` : v
}

// Caracteres especiales del formato WIFI: \ ; , : "
const wifiEscape = (s: string) => s.replace(/([\\;,:"])/g, '\\$1')

type Opts = {
  text: string
  ecl: Ecl
  fg: string
  bg: string
  style: Style
  margin: number // en módulos
  logo: HTMLImageElement | null
  title: string
  subtitle: string
}

/** Luminancia relativa (0 oscuro … 1 claro) para avisar si el QR no tiene contraste. */
function luminance(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return 0
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** ¿El módulo (r, c) es parte de uno de los 3 cuadros de las esquinas? (se dibujan siempre cuadrados) */
function inFinder(r: number, c: number, size: number) {
  return (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7)
}

/** Dibuja el QR (y el texto opcional debajo) en un canvas de `px` de ancho. */
function drawQr(canvas: HTMLCanvasElement, o: Opts, px: number) {
  const qr = QRCode.create(o.text, { errorCorrectionLevel: o.logo ? 'H' : o.ecl })
  const n = qr.modules.size
  const total = n + o.margin * 2
  const cell = px / total
  const hasLabel = !!(o.title.trim() || o.subtitle.trim())
  const titleSize = Math.round(px * 0.065)
  const subSize = Math.round(px * 0.05)
  const labelH = hasLabel ? Math.round((o.title.trim() ? titleSize * 1.4 : 0) + (o.subtitle.trim() ? subSize * 1.4 : 0) + px * 0.05) : 0

  canvas.width = px
  canvas.height = px + labelH
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = o.bg
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = o.fg

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.modules.get(r, c)) continue
      const x = (c + o.margin) * cell
      const y = (r + o.margin) * cell
      if (o.style === 'dots' && !inFinder(r, c, n)) {
        ctx.beginPath()
        ctx.arc(x + cell / 2, y + cell / 2, cell * 0.45, 0, Math.PI * 2)
        ctx.fill()
      } else {
        // +0.5 evita líneas finas entre módulos al escalar
        ctx.fillRect(Math.floor(x), Math.floor(y), Math.ceil(cell + 0.5), Math.ceil(cell + 0.5))
      }
    }
  }

  if (o.logo) {
    const box = n * cell * 0.24
    const pad = box * 0.12
    const cx = px / 2
    const cy = (o.margin + n / 2) * cell
    ctx.fillStyle = o.bg
    roundRect(ctx, cx - box / 2 - pad, cy - box / 2 - pad, box + pad * 2, box + pad * 2, box * 0.2)
    ctx.fill()
    ctx.drawImage(o.logo, cx - box / 2, cy - box / 2, box, box)
  }

  if (hasLabel) {
    ctx.fillStyle = o.fg
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    let y = px - o.margin * cell * 0.4
    if (o.title.trim()) {
      ctx.font = `700 ${titleSize}px system-ui, sans-serif`
      ctx.fillText(fit(ctx, o.title.trim(), px * 0.92), px / 2, y)
      y += titleSize * 1.4
    }
    if (o.subtitle.trim()) {
      ctx.font = `500 ${subSize}px system-ui, sans-serif`
      ctx.fillText(fit(ctx, o.subtitle.trim(), px * 0.92), px / 2, y)
    }
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

/** Recorta el texto con "…" si no cabe en el ancho. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text
  let t = text
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1)
  return t + '…'
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Versión vectorial (para imprenta o para escalar sin perder calidad). */
function buildSvg(o: Opts, logoDataUrl: string | null): string {
  const qr = QRCode.create(o.text, { errorCorrectionLevel: o.logo ? 'H' : o.ecl })
  const n = qr.modules.size
  const total = n + o.margin * 2
  const title = o.title.trim()
  const sub = o.subtitle.trim()
  const labelH = title || sub ? (title ? 2.6 : 0) + (sub ? 2 : 0) + 1 : 0
  const parts: string[] = []
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.modules.get(r, c)) continue
      const x = c + o.margin
      const y = r + o.margin
      parts.push(
        o.style === 'dots' && !inFinder(r, c, n)
          ? `<circle cx="${x + 0.5}" cy="${y + 0.5}" r="0.45"/>`
          : `<rect x="${x}" y="${y}" width="1.02" height="1.02"/>`,
      )
    }
  }
  let logo = ''
  if (logoDataUrl) {
    const box = n * 0.24
    const pad = box * 0.12
    const c = o.margin + n / 2
    logo = `<rect x="${c - box / 2 - pad}" y="${c - box / 2 - pad}" width="${box + pad * 2}" height="${box + pad * 2}" rx="${box * 0.2}" fill="${o.bg}"/>` +
      `<image href="${logoDataUrl}" x="${c - box / 2}" y="${c - box / 2}" width="${box}" height="${box}"/>`
  }
  let label = ''
  let y = total - o.margin * 0.4
  if (title) {
    label += `<text x="${total / 2}" y="${y + 1.8}" font-size="1.8" font-weight="700">${xml(title)}</text>`
    y += 2.6
  }
  if (sub) label += `<text x="${total / 2}" y="${y + 1.4}" font-size="1.4" font-weight="500">${xml(sub)}</text>`
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total + labelH}" width="1024" height="${Math.round((1024 * (total + labelH)) / total)}" shape-rendering="crispEdges">
<rect width="100%" height="100%" fill="${o.bg}"/>
<g fill="${o.fg}">${parts.join('')}</g>${logo}
<g fill="${o.fg}" text-anchor="middle" font-family="system-ui, sans-serif">${label}</g>
</svg>`
}

function slugFile(s: string) {
  return norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'qr'
}

export default function AdminQr() {
  const origin = window.location.origin
  const { categories } = useCategories()
  const [products, setProducts] = useState<Product[]>([])

  const [kind, setKind] = useState<Kind>('store')
  const [url, setUrl] = useState('')
  // Link editado a mano sobre el que propone el tipo elegido (null = usar el propuesto)
  const [linkEdit, setLinkEdit] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [productId, setProductId] = useState('')
  const [productQuery, setProductQuery] = useState('')
  const [categorySlug, setCategorySlug] = useState('')
  const [waPhone, setWaPhone] = useState('')
  const [waMessage, setWaMessage] = useState('Hola! Vengo desde el código QR 👋')
  const [wifi, setWifi] = useState({ ssid: '', password: '', security: 'WPA', hidden: false })

  const [fg, setFg] = useState('#111111')
  const [bg, setBg] = useState('#ffffff')
  const [style, setStyle] = useState<Style>('square')
  const [ecl, setEcl] = useState<Ecl>('M')
  const [margin, setMargin] = useState(4)
  const [withLogo, setWithLogo] = useState(true)
  const [title, setTitle] = useState('')
  const [subtitle, setSubtitle] = useState('')
  const [labelTouched, setLabelTouched] = useState(false)
  const [size, setSize] = useState(1024)
  const [copies, setCopies] = useState(12)

  const [logo, setLogo] = useState<HTMLImageElement | null>(null)
  const [copied, setCopied] = useState(false)
  const preview = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    adminApi.list().then(setProducts).catch(() => {})
    const img = new Image()
    img.onload = () => setLogo(img)
    img.src = LOGO_SRC
  }, [])

  const product = products.find((p) => p.id === productId)
  const category = categories.find((c) => c.slug === categorySlug)

  // Contenido que propone el tipo elegido ('' = falta completar)
  const generated = useMemo(() => {
    switch (kind) {
      case 'store':
        return `${origin}/`
      case 'product':
        return product ? `${origin}/producto/${encodeURIComponent(product.id)}` : ''
      case 'category':
        return category ? `${origin}/categoria/${encodeURIComponent(category.slug)}` : ''
      case 'url':
        return url
      case 'whatsapp': {
        const digits = waPhone.replace(/\D/g, '')
        if (digits.length < 8) return ''
        return `https://wa.me/${digits}${waMessage.trim() ? `?text=${encodeURIComponent(waMessage.trim())}` : ''}`
      }
      case 'wifi':
        if (!wifi.ssid.trim()) return ''
        return `WIFI:T:${wifi.security === 'nopass' ? 'nopass' : wifi.security};S:${wifiEscape(wifi.ssid)};${wifi.security === 'nopass' ? '' : `P:${wifiEscape(wifi.password)};`}${wifi.hidden ? 'H:true;' : ''};`
      case 'text':
        return text.trim()
    }
  }, [kind, origin, product, category, url, waPhone, waMessage, wifi, text])

  // Al cambiar de tipo, producto, número, etc. el link vuelve a ser el propuesto
  useEffect(() => setLinkEdit(null), [generated])

  // El campo "Link" es editable en todos los tipos de enlace; Wi-Fi y Texto tienen sus propios campos
  const editableLink = kind !== 'wifi' && kind !== 'text'
  const linkValue = kind === 'url' ? url : linkEdit ?? generated
  const setLinkValue = (v: string) => (kind === 'url' ? setUrl(v) : setLinkEdit(v))
  const content = editableLink ? normalizeLink(linkValue) : generated
  const notALink = editableLink && !!content && !hasScheme(content)

  // Texto bajo el QR sugerido según el tipo (hasta que el admin lo escriba a mano)
  useEffect(() => {
    if (labelTouched) return
    if (kind === 'store') { setTitle(STORE_NAME); setSubtitle('Escanea y mira el catálogo') }
    else if (kind === 'product') { setTitle(product?.name ?? ''); setSubtitle(product ? formatPrice(product.price) : '') }
    else if (kind === 'category') { setTitle(category?.name ?? ''); setSubtitle(STORE_NAME) }
    else if (kind === 'whatsapp') { setTitle('Escríbenos por WhatsApp'); setSubtitle('') }
    else if (kind === 'wifi') { setTitle('Wi-Fi'); setSubtitle(wifi.ssid) }
    else { setTitle(''); setSubtitle('') }
  }, [kind, product, category, wifi.ssid, labelTouched])

  const tooLong = useMemo(() => {
    if (!content) return false
    try {
      QRCode.create(content, { errorCorrectionLevel: withLogo ? 'H' : ecl })
      return false
    } catch {
      return true
    }
  }, [content, ecl, withLogo])

  const opts: Opts | null =
    content && !tooLong ? { text: content, ecl, fg, bg, style, margin, logo: withLogo ? logo : null, title, subtitle } : null

  useEffect(() => {
    if (preview.current && opts) drawQr(preview.current, opts, 640)
  })

  const lowContrast = (() => {
    const [a, b] = [luminance(fg), luminance(bg)]
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4 || a > b // el fondo debe ser más claro
  })()

  const fileBase = `qr-${slugFile(title || (kind === 'store' ? STORE_NAME : kind))}`

  const download = (href: string, name: string) => {
    const a = document.createElement('a')
    a.href = href
    a.download = name
    a.click()
  }

  const onPng = () => {
    if (!opts) return
    const c = document.createElement('canvas')
    drawQr(c, opts, size)
    download(c.toDataURL('image/png'), `${fileBase}.png`)
  }

  const logoDataUrl = () => {
    if (!opts?.logo) return null
    const c = document.createElement('canvas')
    c.width = c.height = 256
    c.getContext('2d')!.drawImage(opts.logo, 0, 0, 256, 256)
    return c.toDataURL('image/png')
  }

  const onSvg = () => {
    if (!opts) return
    const blob = new Blob([buildSvg(opts, logoDataUrl())], { type: 'image/svg+xml' })
    const href = URL.createObjectURL(blob)
    download(href, `${fileBase}.svg`)
    setTimeout(() => URL.revokeObjectURL(href), 1000)
  }

  // Hoja para imprimir con varias copias (etiquetas, stickers, mesón)
  const onPrint = () => {
    if (!opts) return
    const c = document.createElement('canvas')
    drawQr(c, opts, 600)
    const img = c.toDataURL('image/png')
    const w = window.open('', '_blank')
    if (!w) return alert('El navegador bloqueó la ventana de impresión. Permite las ventanas emergentes para este sitio.')
    const n = Math.min(60, Math.max(1, copies))
    w.document.write(`<!DOCTYPE html><html><head><title>${xml(fileBase)}</title><style>
      @page { margin: 10mm; } body { margin: 0; font-family: system-ui, sans-serif; }
      .grid { display: grid; grid-template-columns: repeat(${n === 1 ? 1 : n <= 4 ? 2 : n <= 12 ? 3 : 4}, 1fr); gap: 6mm; }
      .grid img { width: 100%; height: auto; break-inside: avoid; border: 1px dashed #ccc; }
      ${n === 1 ? '.grid { max-width: 120mm; margin: 0 auto; }' : ''}
    </style></head><body><div class="grid">${Array.from({ length: n }, () => `<img src="${img}" alt="">`).join('')}</div>
    <script>window.onload = () => { window.print() }</script></body></html>`)
    w.document.close()
  }

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(content)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* sin permiso de portapapeles */
    }
  }

  const productMatches = useMemo(() => {
    const q = norm(productQuery.trim())
    return products.filter((p) => !q || norm(p.name).includes(q)).slice(0, 24)
  }, [products, productQuery])


  return (
    <>
      <div className="admin-title">
        <div>
          <h1>Generador de QR</h1>
          <p className="muted">Crea códigos QR para la tienda, tus productos, WhatsApp o el Wi-Fi, y descárgalos o imprímelos.</p>
        </div>
      </div>

      <div className="qr-layout">
        <div className="qr-config">
          <section className="panel">
            <p className="legend">1. ¿Qué abre el QR?</p>
            <div className="chips qr-kinds" role="group" aria-label="Tipo de QR">
              {KINDS.map((k) => (
                <button key={k.key} className={`chip sm ${kind === k.key ? 'active' : ''}`} aria-pressed={kind === k.key}
                  onClick={() => { setKind(k.key); setLabelTouched(false) }}>
                  <Icon name={k.icon} size={14} /> {k.label}
                </button>
              ))}
            </div>

            {kind === 'store' && <p className="muted small">Abre la página de inicio: <strong>{origin}</strong></p>}

            {kind === 'product' && (
              <div className="qr-picker">
                <div className="search admin-search">
                  <Icon name="search" size={18} />
                  <input type="search" placeholder="Buscar producto…" value={productQuery} onChange={(e) => setProductQuery(e.target.value)} aria-label="Buscar producto" />
                </div>
                <div className="qr-products">
                  {productMatches.map((p) => (
                    <button key={p.id} type="button" className={`qr-product ${p.id === productId ? 'active' : ''}`}
                      onClick={() => { setProductId(p.id); setLabelTouched(false) }}>
                      <span className="qr-product-thumb"><ProductImage product={p} /></span>
                      <span className="qr-product-name">{p.name}</span>
                      <span className="muted small">{formatPrice(p.price)}{p.hidden ? ' · oculto' : ''}</span>
                    </button>
                  ))}
                  {!productMatches.length && <p className="muted small">Ningún producto coincide.</p>}
                </div>
                {product?.hidden && <p className="field-hint warn">Este producto está oculto: quien escanee no podrá verlo hasta que lo publiques.</p>}
              </div>
            )}

            {kind === 'category' && (
              <label className="field">
                <span>Categoría</span>
                <select value={categorySlug} onChange={(e) => { setCategorySlug(e.target.value); setLabelTouched(false) }}>
                  <option value="">Elige una categoría…</option>
                  {categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                </select>
              </label>
            )}

            {kind === 'whatsapp' && (
              <>
                <label className="field">
                  <span>Número (con código de país)</span>
                  <input type="tel" inputMode="tel" value={waPhone} onChange={(e) => setWaPhone(e.target.value)} placeholder="+56 9 1234 5678" />
                </label>
                <label className="field">
                  <span>Mensaje que aparece escrito (opcional)</span>
                  <textarea rows={2} value={waMessage} onChange={(e) => setWaMessage(e.target.value)} maxLength={300} />
                </label>
              </>
            )}

            {kind === 'wifi' && (
              <div className="qr-grid2">
                <label className="field">
                  <span>Nombre de la red</span>
                  <input value={wifi.ssid} onChange={(e) => setWifi({ ...wifi, ssid: e.target.value })} />
                </label>
                <label className="field">
                  <span>Seguridad</span>
                  <select value={wifi.security} onChange={(e) => setWifi({ ...wifi, security: e.target.value })}>
                    <option value="WPA">WPA / WPA2 / WPA3</option>
                    <option value="WEP">WEP</option>
                    <option value="nopass">Sin contraseña</option>
                  </select>
                </label>
                {wifi.security !== 'nopass' && (
                  <label className="field">
                    <span>Contraseña</span>
                    <input value={wifi.password} onChange={(e) => setWifi({ ...wifi, password: e.target.value })} autoComplete="off" />
                  </label>
                )}
                <label className="check">
                  <input type="checkbox" checked={wifi.hidden} onChange={(e) => setWifi({ ...wifi, hidden: e.target.checked })} /> Red oculta
                </label>
              </div>
            )}

            {kind === 'text' && (
              <label className="field">
                <span>Texto</span>
                <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Ej: Gracias por tu compra 💛" />
              </label>
            )}

            {editableLink && (
              <div className="field qr-link">
                <label htmlFor="qr-link">
                  {kind === 'url' ? 'Pega o escribe el link' : 'Link del QR'}{' '}
                  {kind !== 'url' && <span className="muted small">(puedes editarlo)</span>}
                </label>
                <div className="qr-link-row">
                  <Icon name="link" size={18} />
                  <input
                    id="qr-link"
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    value={linkValue}
                    onChange={(e) => setLinkValue(e.target.value)}
                    placeholder="https://instagram.com/mankers3dn"
                    autoFocus={kind === 'url'}
                  />
                  {linkValue && (
                    <button type="button" className="icon-btn" onClick={() => setLinkValue('')} aria-label="Borrar link" title="Borrar">
                      <Icon name="close" size={16} />
                    </button>
                  )}
                </div>
                <div className="qr-link-foot">
                  {notALink ? (
                    <span className="field-hint warn">No parece un link: el QR mostrará este texto tal cual.</span>
                  ) : content && content !== linkValue.trim() ? (
                    <span className="muted small">Se usará <strong>{content}</strong></span>
                  ) : (
                    <span className="muted small">El QR se actualiza al instante mientras escribes.</span>
                  )}
                  {kind !== 'url' && linkEdit !== null && linkEdit !== generated && !!generated && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLinkEdit(null)}>Restaurar</button>
                  )}
                </div>
                <div className="qr-content-actions">
                  <button type="button" className="btn btn-ghost btn-sm" disabled={!content} onClick={onCopy}>{copied ? '¡Copiado!' : 'Copiar'}</button>
                  {/^https?:\/\//.test(content) && (
                    <a className="btn btn-ghost btn-sm" href={content} target="_blank" rel="noreferrer">Probar link</a>
                  )}
                </div>
              </div>
            )}
          </section>

          <section className="panel">
            <p className="legend">2. Texto bajo el QR</p>
            <div className="qr-grid2">
              <label className="field">
                <span>Título</span>
                <input value={title} maxLength={60} onChange={(e) => { setTitle(e.target.value); setLabelTouched(true) }} placeholder="Opcional" />
              </label>
              <label className="field">
                <span>Subtítulo</span>
                <input value={subtitle} maxLength={80} onChange={(e) => { setSubtitle(e.target.value); setLabelTouched(true) }} placeholder="Opcional" />
              </label>
            </div>
          </section>

          <section className="panel">
            <p className="legend">3. Diseño</p>
            <div className="qr-grid2">
              <label className="field qr-color">
                <span>Color del código</span>
                <span><input type="color" value={fg} onChange={(e) => setFg(e.target.value)} /> {fg}</span>
              </label>
              <label className="field qr-color">
                <span>Fondo</span>
                <span><input type="color" value={bg} onChange={(e) => setBg(e.target.value)} /> {bg}</span>
              </label>
              <label className="field">
                <span>Forma</span>
                <select value={style} onChange={(e) => setStyle(e.target.value as Style)}>
                  <option value="square">Cuadrados (clásico)</option>
                  <option value="dots">Puntos</option>
                </select>
              </label>
              <label className="field">
                <span>Borde blanco</span>
                <select value={margin} onChange={(e) => setMargin(Number(e.target.value))}>
                  <option value={2}>Pequeño</option>
                  <option value={4}>Normal (recomendado)</option>
                  <option value={6}>Grande</option>
                </select>
              </label>
              <label className="field">
                <span>Resistencia a daños</span>
                <select value={withLogo ? 'H' : ecl} disabled={withLogo} onChange={(e) => setEcl(e.target.value as Ecl)}>
                  <option value="L">Baja (código más simple)</option>
                  <option value="M">Media</option>
                  <option value="Q">Alta</option>
                  <option value="H">Máxima</option>
                </select>
                {withLogo && <span className="muted small">Con logo se usa la máxima.</span>}
              </label>
              <label className="check qr-logo-check">
                <input type="checkbox" checked={withLogo} onChange={(e) => setWithLogo(e.target.checked)} /> Logo de {STORE_NAME} al centro
              </label>
            </div>
            <div className="chips">
              {[['#111111', '#ffffff'], ['#1f3a5f', '#ffffff'], ['#7a2e0e', '#fff6ec'], ['#145c3a', '#f2fbf5']].map(([f, b]) => (
                <button key={f} type="button" className="qr-swatch" style={{ background: b, color: f }} onClick={() => { setFg(f); setBg(b) }} title="Usar estos colores">
                  ■
                </button>
              ))}
            </div>
            {lowContrast && <p className="field-hint warn">Poco contraste: algunos celulares no lo van a leer. Usa un código oscuro sobre fondo claro.</p>}
          </section>
        </div>

        <aside className="qr-preview panel">
          <p className="legend">Vista previa</p>
          {opts ? (
            <canvas ref={preview} className="qr-canvas" aria-label={`Código QR: ${content}`} />
          ) : (
            <div className="qr-empty">
              <Icon name="qr" size={30} />
              <p className="muted small">{tooLong ? 'El contenido es demasiado largo para un QR. Acórtalo.' : 'Completa los datos para ver el QR.'}</p>
            </div>
          )}

          {content && !tooLong && (
            <div className="qr-content">
              <span className="muted small">Abre</span>
              <code title={kind === 'wifi' ? undefined : content}>{kind === 'wifi' ? `Red Wi-Fi ${wifi.ssid}` : content}</code>
            </div>
          )}

          <div className="qr-downloads">
            <label className="field">
              <span>Tamaño PNG</span>
              <select value={size} onChange={(e) => setSize(Number(e.target.value))}>
                <option value={512}>512 px (redes, WhatsApp)</option>
                <option value={1024}>1024 px (recomendado)</option>
                <option value={2048}>2048 px (impresión grande)</option>
              </select>
            </label>
            <div className="qr-buttons">
              <button className="btn btn-primary" disabled={!opts} onClick={onPng}>
                <Icon name="download" size={16} /> PNG
              </button>
              <button className="btn btn-ghost" disabled={!opts} onClick={onSvg} title="Vectorial: no pierde calidad al agrandarlo (imprenta)">
                <Icon name="download" size={16} /> SVG
              </button>
            </div>
            <div className="qr-print">
              <label className="field">
                <span>Copias por hoja</span>
                <input type="number" min={1} max={60} value={copies} onChange={(e) => setCopies(Number(e.target.value) || 1)} />
              </label>
              <button className="btn btn-ghost" disabled={!opts} onClick={onPrint}>Imprimir</button>
            </div>
          </div>
          <p className="muted small">Antes de imprimir muchas copias, pruébalo escaneando con tu celular.</p>
        </aside>
      </div>
    </>
  )
}
