/**
 * Página cheia v3.1 com cabeçalho livre (esquerda + título + direita).
 *
 * O `FullPageCard` só tem "voltar" OU uma ação à direita; algumas telas
 * da leva 6 precisam das duas coisas (Perfil: voltar + ajustes/mais;
 * Editar perfil: Cancelar + Salvar; Denunciar: fechar/voltar + título).
 * Mesma casca do FullPageCard (container, animação, foco preso), só o
 * cabeçalho muda. Esc é tratado pelo LayerRenderer (fecha a do topo).
 *
 * `variant="tab"`: o Perfil como aba da barra de navegação. Sem diálogo
 * modal nem foco preso; deixa a barra (z-30) visível embaixo.
 */
import type { ReactNode } from 'react'
import { useEffect, useRef } from 'react'
import { m, useReducedMotion } from 'framer-motion'
import { Icon } from '../Brand/Brand'
import { useFocusTrap } from '../UI/useFocusTrap'
import {
  FULL_PAGE_CARD_CONTAINER_CLASS,
  FULL_PAGE_CARD_WITH_NAV_CLASS,
  fullPageCardMotionAnimate,
  fullPageCardMotionExit,
  fullPageCardMotionInitial,
} from '../UI/FullPageCard'
import { MOTION } from '../../lib/motion'
import { FOCUS } from './v31-ui'

export function HeaderIconButton({
  icon,
  label,
  onClick,
}: {
  icon: 'voltar' | 'fechar' | 'engrenagem' | 'mais'
  label: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-drift-text ${FOCUS}`}
    >
      <Icon name={icon} size={icon === 'engrenagem' || icon === 'mais' ? 22 : 24} />
    </button>
  )
}

export function HeaderTextButton({
  children,
  onClick,
  disabled,
  testId,
}: {
  children: ReactNode
  onClick: () => void
  disabled?: boolean
  testId?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className={`min-h-11 rounded-lg px-1 font-sans text-[15px] font-semibold text-drift-text disabled:text-drift-muted ${FOCUS}`}
    >
      {children}
    </button>
  )
}

export interface V31PageProps {
  ariaLabel: string
  title?: ReactNode
  /** Título grande (28 px) das telas de aba ("Perfil"). */
  big?: boolean
  /** Centraliza o título entre esquerda e direita (Editar perfil). */
  centered?: boolean
  left?: ReactNode
  right?: ReactNode
  children: ReactNode
  footer?: ReactNode
  variant?: 'layer' | 'tab'
  testId?: string
  /**
   * Esc fecha. Só para quem NÃO está na pilha de layers (ex.: Denunciar,
   * montado pelo PostViewer); nas layers o LayerRenderer já cuida do Esc.
   */
  onEscape?: () => void
}

export function V31Page({
  ariaLabel,
  title,
  big = false,
  centered = false,
  left,
  right,
  children,
  footer,
  variant = 'layer',
  testId,
  onEscape,
}: V31PageProps) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  useFocusTrap(rootRef, variant === 'layer')
  const reduced = useReducedMotion()

  useEffect(() => {
    if (!onEscape) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onEscape()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onEscape])

  // Sem título visível (perfil de outra pessoa), o h2 não fica vazio para
  // o leitor de tela: leva o mesmo rótulo da tela, só para ele.
  const heading = title ?? <span className="sr-only">{ariaLabel}</span>
  const header = (
    <header
      className={
        centered
          ? 'grid h-[52px] shrink-0 grid-cols-[1fr_auto_1fr] items-center px-4 text-drift-text'
          : `flex h-[52px] shrink-0 items-center gap-1.5 text-drift-text ${left ? 'pl-1.5' : 'pl-4'} pr-2.5`
      }
    >
      {centered ? (
        <>
          <span className="justify-self-start">{left}</span>
          <h2 className="tracking-head font-display text-[18px] font-bold leading-none">{heading}</h2>
          <span className="justify-self-end">{right}</span>
        </>
      ) : (
        <>
          {left}
          <h2
            className={`tracking-head min-w-0 flex-1 truncate font-display font-bold leading-none ${
              big ? 'text-[28px]' : 'text-[20px]'
            }`}
          >
            {heading}
          </h2>
          {right}
        </>
      )}
    </header>
  )

  if (variant === 'tab') {
    return (
      <section
        aria-label={ariaLabel}
        data-testid={testId}
        className={FULL_PAGE_CARD_WITH_NAV_CLASS}
      >
        {header}
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer && <div className="shrink-0">{footer}</div>}
      </section>
    )
  }

  return (
    <m.div
      ref={rootRef}
      initial={reduced ? { opacity: 0.95 } : fullPageCardMotionInitial()}
      animate={fullPageCardMotionAnimate()}
      exit={reduced ? { opacity: 0 } : fullPageCardMotionExit()}
      transition={reduced ? { duration: 0 } : MOTION.base}
      className={FULL_PAGE_CARD_CONTAINER_CLASS}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      data-testid={testId}
    >
      {header}
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      {footer && <div className="shrink-0">{footer}</div>}
    </m.div>
  )
}
