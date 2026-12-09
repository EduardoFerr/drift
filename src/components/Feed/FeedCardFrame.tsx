/**
 * Moldura do card atual no feed. Além da classe comum (feed-card-frame.ts),
 * expõe `--status-band-inset`: quantos px do topo do card a faixa de status
 * cobre agora (0 sem faixa). A faixa continua flutuando (não empurra o feed,
 * CLS — PR #8); só a foto larga usa a variável para descer o bastante e não
 * ficar coberta (SubpostLayout › WideLayout). Retrato segue cobrindo o card.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { FEED_CARD_FRAME_CLASS } from '../Post/feed-card-frame'
import { useStatusBandShown, layoutTop } from './StatusBand'

/** Folga entre a faixa e a foto. */
const GAP_PX = 6

export function FeedCardFrame({ bandVisible, children }: { bandVisible: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const shown = useStatusBandShown((s) => s.shown)
  const bottom = useStatusBandShown((s) => s.bottom)
  const [inset, setInset] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const overlap = bottom - layoutTop(el)
      setInset(bandVisible && shown && overlap > 0 ? Math.ceil(overlap) + GAP_PX : 0)
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [bandVisible, shown, bottom])
  return (
    <div
      ref={ref}
      className={FEED_CARD_FRAME_CLASS}
      style={{ '--status-band-inset': `${inset}px` } as CSSProperties}
    >
      {children}
    </div>
  )
}
