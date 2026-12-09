/**
 * Marca e ícones do sistema v3.1. Formas em brand-data.ts (geradas do
 * design); aqui só o desenho em React.
 */
import { BRAND_RED, ICONS, SYM, WORDMARK, type IconName, type SymVariant } from './brand-data'

export { BRAND_RED, type IconName }

/** Variante do símbolo pelo tamanho: M até 23 px, B até 32 px, A acima. */
export function pickSymVariant(size: number): SymVariant {
  return size < 24 ? 'M' : size <= 32 ? 'B' : 'A'
}

export function DriftSymbol({
  size = 24,
  ink = 'currentColor',
  origin = BRAND_RED,
  variant,
  title,
}: {
  size?: number
  ink?: string
  origin?: string
  variant?: SymVariant
  title?: string
}) {
  const v = SYM[variant ?? pickSymVariant(size)]
  const [dx, dy] = v.offset
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className="flex-none"
    >
      <g transform={`translate(${dx} ${dy})`}>
        {v.spokes.map((s, i) => (
          <g key={i}>
            <path d={`M${s.x1} ${s.y1}L${s.x2} ${s.y2}`} stroke={ink} strokeWidth={v.w} strokeLinecap="butt" />
            <circle cx={s.x2} cy={s.y2} r={s.r} fill={ink} />
          </g>
        ))}
        <circle cx={50} cy={50} r={v.o} fill={origin} />
      </g>
    </svg>
  )
}

/** Marca nominal "drift" com o ponto vermelho. `size` = corpo da letra. */
export function Wordmark({ size = 26, ink = 'currentColor', red = BRAND_RED }: { size?: number; ink?: string; red?: string }) {
  const [x, y, w, h] = WORDMARK.vb as [number, number, number, number]
  const k = size / WORDMARK.em
  return (
    <svg
      width={+(w * k).toFixed(1)}
      height={+(h * k).toFixed(1)}
      viewBox={`${x} ${y} ${w} ${h}`}
      role="img"
      aria-label="drift"
      className="inline-block flex-none"
    >
      <path d={WORDMARK.d} fill={ink} />
      <circle cx={WORDMARK.dot.cx} cy={WORDMARK.dot.cy} r={WORDMARK.dot.r} fill={red} />
    </svg>
  )
}

/** Ícone de linha 24×24, traço 2 px. Decorativo por padrão (aria-hidden). */
export function Icon({
  name,
  size = 24,
  strokeWidth = 2,
  className,
  label,
}: {
  name: IconName
  size?: number
  strokeWidth?: number
  className?: string
  label?: string
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={`flex-none ${className ?? ''}`}
      // Formas fixas do design (brand-data.ts), nunca conteúdo de usuário.
      dangerouslySetInnerHTML={{ __html: ICONS[name] }}
    />
  )
}
