/**
 * Rodada 2 · D5 — anel de 64 px em volta do dedo enquanto segura o post.
 *
 * Enche em HOLD_MS (500 ms, linear) animando só `stroke-dashoffset`
 * (163,4 → 0). Ao cancelar, some em HOLD_CANCEL_FADE_MS (120 ms) por
 * `opacity`. Posição (left/top) é gravada uma vez no toque — nada muda
 * de layout por quadro. Com "menos movimento", o arco já aparece cheio
 * e só a cor muda. CSS em src/styles/ripple.css (.hold-ring).
 */
import { HOLD_CANCEL_FADE_MS, HOLD_MS } from '../../lib/hold-gesture'

export const HOLD_RING_SIZE = 64
export const HOLD_RING_R = 26
/** 2πr com r = 26. */
export const HOLD_RING_DASH = 163.4

export type HoldRingPhase = 'filling' | 'cancel'

export function HoldRing({
  x,
  y,
  phase,
  reduced,
}: {
  x: number
  y: number
  phase: HoldRingPhase
  reduced: boolean
}) {
  const half = HOLD_RING_SIZE / 2
  return (
    <svg
      data-testid="hold-ring"
      data-phase={phase}
      aria-hidden="true"
      width={HOLD_RING_SIZE}
      height={HOLD_RING_SIZE}
      viewBox={`0 0 ${HOLD_RING_SIZE} ${HOLD_RING_SIZE}`}
      className={`hold-ring${reduced ? ' hold-ring--reduced' : ''}`}
      style={
        {
          left: x - half,
          top: y - half,
          '--hold-ms': `${HOLD_MS}ms`,
          '--hold-fade-ms': `${HOLD_CANCEL_FADE_MS}ms`,
        } as React.CSSProperties
      }
    >
      <circle className="hold-ring__track" cx={half} cy={half} r={HOLD_RING_R} fill="none" strokeWidth={4} />
      <circle
        className="hold-ring__arc"
        cx={half}
        cy={half}
        r={HOLD_RING_R}
        fill="none"
        strokeWidth={4}
        strokeLinecap="round"
        strokeDasharray={HOLD_RING_DASH}
        transform={`rotate(-90 ${half} ${half})`}
      />
    </svg>
  )
}
