/**
 * Moldura do card atual no feed. Além da classe comum (feed-card-frame.ts),
 * expõe `--status-band-inset`: quantos px do topo do card a faixa de status
 * cobre agora (0 sem faixa). A faixa continua flutuando (não empurra o feed,
 * CLS — PR #8); só a foto larga usa a variável para descer o bastante e não
 * ficar coberta (SubpostLayout › WideLayout). Retrato segue cobrindo o card.
 *
 * Rodada 2 (pendência 1): quando a faixa aparece (ou some) com a foto larga
 * já na tela, a foto não pula. FLIP: o recuo entra no layout e
 * `--status-band-slide` (translateY) compensa no mesmo quadro; dois quadros
 * depois o slide volta a 0 com `--status-band-slide-transition` (só
 * transform). Com "menos movimento" assenta direto; um card que já nasce com
 * a faixa na tela não anima (o recuo inicial não é mudança).
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { create } from 'zustand'
import { useReducedMotion } from 'framer-motion'
import { MOTION } from '../../lib/motion'
import { FEED_CARD_FRAME_CLASS } from '../Post/feed-card-frame'
import { useStatusBandShown, layoutTop } from './StatusBand'

/**
 * Tamanho atual da moldura do feed (null antes de montar). A prévia do
 * compositor usa a mesma altura para o card sair com as mesmas medidas.
 */
export const useFeedCardSize = create<{ size: { w: number; h: number } | null }>(() => ({ size: null }))

/** Folga entre a faixa e a foto. */
const GAP_PX = 6

/** Transição do slide da foto: só transform, no token `base`. */
const SLIDE_TRANSITION = `transform ${Math.round(MOTION.base.duration * 1000)}ms cubic-bezier(${MOTION.base.ease.join(',')})`

export function FeedCardFrame({ bandVisible, children }: { bandVisible: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const shown = useStatusBandShown((s) => s.shown)
  const bottom = useStatusBandShown((s) => s.bottom)
  const [inset, setInset] = useState(0)
  // FLIP do recuo: `from` = onde a foto estava em relação ao lugar novo.
  const [slide, setSlide] = useState<{ from: number; run: boolean }>({ from: 0, run: false })
  const reduced = useReducedMotion()
  const reducedRef = useRef(reduced)
  reducedRef.current = reduced
  /** Último recuo aplicado (null antes da primeira medida). */
  const lastInset = useRef<number | null>(null)
  const frames = useRef<number[]>([])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const cancelFrames = () => {
      frames.current.forEach((id) => cancelAnimationFrame(id))
      frames.current = []
    }
    const update = (animate: boolean) => {
      const overlap = bottom - layoutTop(el)
      const next = bandVisible && shown && overlap > 0 ? Math.ceil(overlap) + GAP_PX : 0
      const prev = lastInset.current
      lastInset.current = next
      setInset(next)
      if (prev === next) return
      cancelFrames()
      // Primeira medida (card que nasce com a faixa), resize ou "menos
      // movimento": assenta direto.
      if (!animate || prev === null || reducedRef.current) {
        setSlide({ from: 0, run: false })
        return
      }
      setSlide({ from: prev - next, run: false })
      frames.current.push(
        requestAnimationFrame(() => {
          frames.current.push(requestAnimationFrame(() => setSlide({ from: 0, run: true })))
        }),
      )
    }
    update(true)
    const onResize = () => update(false)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [bandVisible, shown, bottom])
  useEffect(
    () => () => {
      frames.current.forEach((id) => cancelAnimationFrame(id))
      frames.current = []
    },
    [],
  )

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => useFeedCardSize.setState({ size: { w: el.offsetWidth, h: el.offsetHeight } })
    update()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return (
    <div
      ref={ref}
      className={FEED_CARD_FRAME_CLASS}
      data-feed-card-frame-band="true"
      style={
        {
          '--status-band-inset': `${inset}px`,
          '--status-band-slide': `${slide.from}px`,
          '--status-band-slide-transition': slide.run ? SLIDE_TRANSITION : 'none',
        } as CSSProperties
      }
    >
      {children}
    </div>
  )
}
