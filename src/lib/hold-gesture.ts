/**
 * Rodada 2 · D5 — segurar o post.
 *
 * Máquina pura do gesto: tocar e segurar 500 ms abre o menu do post;
 * mexer mais de 10 px ou soltar antes cancela. Sem DOM, sem React: o
 * relógio entra por `setTimer`/`clearTimer` (testável com fake timers).
 *
 * O anel (HoldRing) é só a leitura visual deste estado: anima transform,
 * opacity e stroke-dashoffset — nada de filtro nem layout por quadro.
 */

export const HOLD_MS = 500
export const HOLD_SLOP_PX = 10
export const HOLD_CANCEL_FADE_MS = 120

export interface HoldDeps<T = unknown> {
  /** Segurou o tempo todo: vibra e abre o menu (quem chama decide). */
  onComplete: () => void
  /** Soltou antes, mexeu além da folga ou foi interrompido. */
  onCancel?: () => void
  setTimer: (fn: () => void, ms: number) => T
  clearTimer: (id: T) => void
}

export interface Hold {
  /** Dedo encostou em (x, y). Reinicia se já havia um gesto. */
  down(x: number, y: number): void
  /** Dedo mexeu: além de HOLD_SLOP_PX do ponto inicial, cancela. */
  move(x: number, y: number): void
  /** Dedo saiu antes do tempo: cancela. Depois de completar, nada. */
  up(): void
  /** Interrupção externa (pointercancel, desmontar). */
  cancel(): void
  readonly active: boolean
}

export function createHold<T>(deps: HoldDeps<T>): Hold {
  let timer: T | null = null
  let start: { x: number; y: number } | null = null

  function clear(): void {
    if (timer !== null) deps.clearTimer(timer)
    timer = null
    start = null
  }

  function cancel(): void {
    if (start === null) return
    clear()
    deps.onCancel?.()
  }

  return {
    down(x, y) {
      clear()
      start = { x, y }
      timer = deps.setTimer(() => {
        timer = null
        start = null
        deps.onComplete()
      }, HOLD_MS)
    },
    move(x, y) {
      if (start === null) return
      if (Math.hypot(x - start.x, y - start.y) > HOLD_SLOP_PX) cancel()
    },
    up() {
      cancel()
    },
    cancel,
    get active() {
      return start !== null
    },
  }
}
