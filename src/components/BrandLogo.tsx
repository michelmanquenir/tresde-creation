import { STORE_NAME } from '../data/catalog'

// Logo de la marca (public/brand/logo.png). Sus letras son blancas: sobre fondos claros
// usa onLight, que lo pone sobre una placa oscura para que se lea en cualquier tema.
type Props = { onLight?: boolean; size?: 'sm' | 'md' | 'lg'; className?: string }

export default function BrandLogo({ onLight = false, size = 'md', className = '' }: Props) {
  return (
    <span className={`brand-logo brand-${size} ${onLight ? 'on-light' : ''} ${className}`}>
      <img src="/brand/logo.png" alt={STORE_NAME} width={640} height={266} decoding="async" />
    </span>
  )
}
