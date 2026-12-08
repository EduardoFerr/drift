/**
 * Moldura das telas de primeiro nível v3.1 (Mapa, Atividade): título grande
 * em Inter Tight, ação opcional à direita.
 *
 * - `variant="layer"` (padrão): tela cheia por cima do app, aberta com
 *   `pushLayer`; prende o foco e tem "voltar" (44 px) quando há `onClose`.
 * - `variant="page"`: bloco no fluxo, para quando a tela for uma aba da
 *   barra de navegação (sem foco preso, sem voltar).
 */

import { FULL_PAGE_CARD_WITH_NAV_CLASS } from '../UI/FullPageCard'
import { useRef, type ReactNode } from 'react'
import { Icon } from '../Brand/Brand'
import { useFocusTrap } from '../UI/useFocusTrap'

export interface ScreenShellProps {
  title: string
  onClose?: () => void
  right?: ReactNode
  variant?: 'layer' | 'page' | 'section'
  children: ReactNode
}

export const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text'

export function ScreenShell({ title, onClose, right, variant = 'layer', children }: ScreenShellProps) {
  const ref = useRef<HTMLDivElement | null>(null)
  const isLayer = variant === 'layer'
  useFocusTrap(ref, isLayer)
  return (
    <div
      ref={ref}
      role={isLayer ? 'dialog' : undefined}
      aria-modal={isLayer ? true : undefined}
      aria-label={isLayer ? title : undefined}
      className={
        isLayer
          ? 'fixed inset-0 z-40 mx-auto flex max-w-md flex-col bg-drift-bg font-sans text-drift-text'
          : variant === 'section'
          ? // seção da barra (v3.1 leva 1): para acima da barra, que segue visível
            `${FULL_PAGE_CARD_WITH_NAV_CLASS} font-sans text-drift-text`
          : 'flex min-h-full flex-col bg-drift-bg font-sans text-drift-text'
      }
    >
      <header className="flex min-h-[52px] shrink-0 items-center gap-1 px-4 pt-2">
        {isLayer && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={`voltar · fechar ${title}`}
            className={`-ml-3 mr-1 flex h-11 w-11 flex-none items-center justify-center rounded-full ${FOCUS_RING}`}
          >
            <Icon name="voltar" />
          </button>
        )}
        <h1 className="tracking-head flex-1 truncate font-display text-[28px] font-bold leading-tight text-drift-text">
          {title}
        </h1>
        {right}
      </header>
      <div className={isLayer || variant === 'section' ? 'min-h-0 flex-1 overflow-y-auto pb-6' : 'flex-1 pb-6'}>{children}</div>
    </div>
  )
}

export interface SegmentedOption<T extends string> {
  value: T
  label: string
  disabled?: boolean
  /** Motivo quando desabilitado (vai para o leitor de tela). */
  disabledReason?: string
}

/** Controle segmentado (v3.1 `seg`): fundo surf2, opção ativa em surface. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: ReadonlyArray<SegmentedOption<T>>
  value: T
  onChange: (v: T) => void
  label: string
}) {
  return (
    <div role="tablist" aria-label={label} className="flex rounded-xl bg-drift-surf2 p-[3px] text-[13px] font-semibold">
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={on}
            aria-disabled={o.disabled || undefined}
            disabled={o.disabled}
            title={o.disabled ? o.disabledReason : undefined}
            aria-label={o.disabled && o.disabledReason ? `${o.label} — ${o.disabledReason}` : undefined}
            onClick={() => !o.disabled && onChange(o.value)}
            className={`min-h-11 flex-1 rounded-[9px] px-1.5 text-center ${FOCUS_RING} ${
              on
                ? 'bg-drift-surface text-drift-text shadow-[0_1px_2px_rgba(0,0,0,.08)]'
                : o.disabled
                  ? 'cursor-not-allowed text-drift-muted opacity-50'
                  : 'text-drift-muted'
            }`}
          >
            {o.label}
          </button>
        )
      })}
    </div>
  )
}
