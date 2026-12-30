import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { Product } from '../data/catalog'
import Icon from './Icon'
import ProductImage from './ProductImage'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Fotos del producto. Con más de una se pasan deslizando: con el dedo usa el scroll nativo del
// navegador (scroll-snap) y con el mouse se arrastra. También con flechas, puntos, miniaturas y teclado.
export default function ProductGallery({ product, color }: { product: Product; color?: string }) {
  const images = product.images ?? []
  const count = images.length
  const [index, setIndex] = useState(0)
  const track = useRef<HTMLDivElement>(null)
  const thumbs = useRef<HTMLDivElement>(null)
  const stopDrag = useRef<(() => void) | null>(null)
  const snapTimer = useRef(0)

  // Al salir de la página en medio de un arrastre
  useEffect(
    () => () => {
      stopDrag.current?.()
      window.clearTimeout(snapTimer.current)
    },
    [],
  )

  // La miniatura activa siempre a la vista (mueve solo la tira, no la página)
  useEffect(() => {
    const strip = thumbs.current
    const thumb = strip?.children[index] as HTMLElement | undefined
    if (!strip || !thumb) return
    strip.scrollTo({ left: thumb.offsetLeft - (strip.clientWidth - thumb.offsetWidth) / 2, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [index])

  if (count < 2) {
    return (
      <div className="pdp-gallery">
        <div className="pdp-media"><ProductImage product={product} color={color} /></div>
      </div>
    )
  }

  const goTo = (i: number) => {
    const el = track.current
    if (!el) return
    const target = Math.max(0, Math.min(count - 1, i))
    el.scrollTo({ left: target * el.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }

  const onScroll = () => {
    const el = track.current
    if (el?.clientWidth) setIndex(Math.max(0, Math.min(count - 1, Math.round(el.scrollLeft / el.clientWidth))))
  }

  const onPointerDown = (e: PointerEvent) => {
    const el = track.current
    if (!el || e.pointerType !== 'mouse' || e.button !== 0) return // el dedo usa el scroll nativo
    window.clearTimeout(snapTimer.current)
    const startX = e.clientX
    const startLeft = el.scrollLeft
    const startIndex = Math.round(startLeft / el.clientWidth)
    el.classList.add('is-dragging') // sin scroll-snap mientras se arrastra

    const onMove = (ev: globalThis.PointerEvent) => {
      el.scrollLeft = startLeft - (ev.clientX - startX)
    }
    const stop = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      stopDrag.current = null
    }
    const onUp = (ev: globalThis.PointerEvent) => {
      stop()
      const dx = ev.clientX - startX
      // Basta un arrastre corto para pasar a la foto siguiente
      const far = Math.abs(dx) > Math.min(60, el.clientWidth * 0.15)
      const nearest = Math.round(el.scrollLeft / el.clientWidth)
      goTo(far && nearest === startIndex ? startIndex - Math.sign(dx) : nearest)
      // El ajuste automático vuelve cuando termina la animación (si no, saltaría de golpe)
      snapTimer.current = window.setTimeout(() => el.classList.remove('is-dragging'), 500)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    stopDrag.current = stop
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    goTo(index + (e.key === 'ArrowRight' ? 1 : -1))
  }

  return (
    <div className="pdp-gallery">
      <div className="pdp-media pdp-carousel" role="group" aria-roledescription="carrusel" aria-label={`Fotos de ${product.name}`}>
        <div
          ref={track}
          className="pdp-track"
          tabIndex={0}
          aria-label="Desliza o usa las flechas del teclado para ver más fotos"
          role="group"
          onScroll={onScroll}
          onPointerDown={onPointerDown}
          onKeyDown={onKeyDown}
          onDragStart={(e) => e.preventDefault()}
        >
          {images.map((_, i) => (
            <div key={i} className="pdp-slide" aria-hidden={i !== index}>
              <ProductImage product={product} color={color} index={i} />
            </div>
          ))}
        </div>
        <span className="pdp-count" aria-live="polite">{index + 1}/{count}</span>
        {index > 0 && (
          <button type="button" className="pdp-arrow is-prev" onClick={() => goTo(index - 1)} aria-label="Foto anterior">
            <Icon name="back" size={18} />
          </button>
        )}
        {index < count - 1 && (
          <button type="button" className="pdp-arrow is-next" onClick={() => goTo(index + 1)} aria-label="Foto siguiente">
            <Icon name="back" size={18} />
          </button>
        )}
        <div className="pdp-dots" aria-hidden="true">
          {images.map((_, i) => <span key={i} className={i === index ? 'active' : ''} />)}
        </div>
      </div>

      <div className="pdp-thumbs" ref={thumbs}>
        {images.map((src, i) => (
          <button
            key={i}
            type="button"
            className={i === index ? 'active' : ''}
            onClick={() => goTo(i)}
            aria-label={`Ver foto ${i + 1}`}
            aria-current={i === index}
          >
            <img src={src} alt="" />
          </button>
        ))}
      </div>
    </div>
  )
}
