/**
 * Cartão único acima da barra de navegação (design 17b; o 14e usa o
 * mesmo desenho). Ícone à esquerda, título + texto, e duas ações lado a
 * lado: "Depois"/"Mais tarde" (contorno) e a ação principal (preenchida).
 */
import { useId, type ReactNode } from 'react'
import { BTN } from '../Boot/buttons'

export interface SuggestCardProps {
  icon: ReactNode
  title: string
  text: string
  laterLabel: string
  primaryLabel: string
  onLater: () => void
  onPrimary: () => void
  /** Anuncia a chegada do cartão a leitores de tela. */
  live?: boolean
  /** Identifica o cartão em testes e no DOM. */
  kind: string
}

export function SuggestCard({ icon, title, text, laterLabel, primaryLabel, onLater, onPrimary, live, kind }: SuggestCardProps) {
  const titleId = useId()
  return (
    <aside
      aria-labelledby={titleId}
      data-suggest={kind}
      className="fixed inset-x-3 bottom-[96px] z-40 mx-auto max-w-[424px] rounded-[18px] bg-drift-surface px-4 py-3.5 font-sans text-drift-text shadow-[0_8px_30px_rgba(0,0,0,0.25)]"
    >
      <div className="flex items-center gap-3" role={live ? 'status' : undefined} aria-live={live ? 'polite' : undefined}>
        <span className="flex flex-none items-center justify-center text-drift-text">{icon}</span>
        <div className="min-w-0 flex-1">
          <p id={titleId} className="text-[15px] font-semibold text-drift-text">
            {title}
          </p>
          <p className="text-[13px] leading-[1.4] text-drift-muted">{text}</p>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <button type="button" className={`${BTN.line} flex-1`} onClick={onLater}>
          {laterLabel}
        </button>
        <button type="button" className={`${BTN.ink} flex-1`} onClick={onPrimary}>
          {primaryLabel}
        </button>
      </div>
    </aside>
  )
}
