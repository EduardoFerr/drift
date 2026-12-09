/**
 * FullPageCard — primitive de overlay fullscreen (substituto de
 * `<FullPageOverlay>`). Convergente com Ted UX spike §5 + Robin QA #1 §7
 * (`nota interna`,
 *  `nota interna`).
 *
 * Diferenças vs FullPageOverlay:
 *
 * 1. **TX-1 fix (sub-card flicker mid-transition)**: opacity inicial é
 *    0.95 (não 0). Sub-card aparece quase-opaco no boot da animação;
 *    durante slide-up de 250ms o user não vê título/botão duplos
 *    sobrepostos translucid mid-transition. Mantém `y: 22 → 0` pra
 *    indicar movimento de card.
 *
 * 2. **TX-2 hard-cap em max-w-md**: SEMPRE aplica `max-w-md mx-auto`,
 *    independente de prop. FullPageOverlay já tinha mas era passível de
 *    override. ThreadView (que NÃO usa FullPageOverlay) precisa do
 *    mesmo cap aplicado externamente — esse arquivo só garante o cap em
 *    instâncias FullPageCard.
 *
 * 3. **TX-11 clickOutToClose opt-in**: por default false (consistente
 *    com comportamento atual de FullPageOverlay). Caller pode habilitar
 *    pra dar UX de modal ("clica fora pra fechar"). Em viewport > sm
 *    onde existe área `border-x` revealing dark area, click nessa área
 *    chama onClose. Em mobile (<= sm) não tem efeito visual (overlay
 *    ocupa 100% width).
 *
 * 4. **DriftButton no FECHAR**: o default headerRight passa de `<button>`
 *    inline pra `<DriftButton variant="ghost">` — primitivo dogfooding
 *    de outro primitivo (eat-your-own-dogfood pattern).
 *
 * Mantém FullPageOverlay API quase idêntica pra migração trivial; única
 * adição é `clickOutToClose` (default false → comportamento atual).
 *
 * Comportamento preservado:
 * - Fixed inset-0, bg drift-bg (opaco)
 * - Slide-up enter / exit (250ms easeOut)
 * - role="dialog" aria-modal
 * - Header opcional (title chartreuse + FECHAR border-accent text-accent2)
 * - Body com overflow-y-auto
 * - Footer opcional (sticky bottom, border-top)
 * - ESC handler (configurável via escDismissible)
 */

import type { ReactNode, MouseEvent as ReactMouseEvent } from 'react'
import { useEffect, useRef } from 'react'
// `m` é o primitive leve do framer-motion (LazyMotion). Features via main.tsx.
import { m, useReducedMotion } from 'framer-motion'
import { Icon } from '../Brand/Brand'
import { useFocusTrap } from './useFocusTrap'
import { MOTION } from '../../lib/motion'

export interface FullPageCardProps {
  /**
   * v3.1: seção da barra de navegação (Mapa, Atividade, Perfil). A tela
   * para acima da barra (que segue visível) e não mostra o voltar.
   */
  withNav?: boolean
  /** Disparado pelo botão close, ESC, e (se habilitado) backdrop click. */
  onClose: () => void
  /** Texto do header (renderizado em h2 Syne 800 chartreuse). */
  title: string
  /**
   * Render opcional à direita do header (default = botão "FECHAR" via
   * `<DriftButton variant="ghost">`).
   * Pra ações alternativas tipo "CANCELAR" no compose.
   * Setar `null` pra esconder o close inteiramente.
   */
  headerRight?: ReactNode | null
  /** Conteúdo do body (scrollable). */
  children: ReactNode
  /** Footer sticky bottom — opcional, com border-top drift-border. */
  footer?: ReactNode
  /** aria-label custom (default = title). */
  ariaLabel?: string
  /** ESC fecha (default true). False em caso de ação destrutiva em vôo. */
  escDismissible?: boolean
  /**
   * Backdrop click fecha (default false). Quando true, click na área
   * border-x (sm+ viewports) chama onClose. TX-11 fix do Ted UX spike.
   */
  clickOutToClose?: boolean
}

/**
 * Pure helper — retorna o motion.initial config pra FullPageCard. TX-1 fix:
 * opacity: 0.95 (não 0) evita translucid mid-state em sub-card abrindo
 * sobre SettingsRoot. Exported pra testes.
 */
export function fullPageCardMotionInitial() {
  // opacity 0.95 é "quase opaco" — durante slide de 250ms, sub-card já
  // bg-drift-bg quase-cheio, não revela conteúdo do card abaixo
  // translucid. Combina com y:22 pra preservar gesto de slide-up.
  return { opacity: 0.95, y: 22 } as const
}

export function fullPageCardMotionAnimate() {
  return { opacity: 1, y: 0 } as const
}

export function fullPageCardMotionExit() {
  // Exit espelha initial (simétrico) — fade pra 0.95 não 0 também
  // mantém consistency.
  return { opacity: 0.95, y: 22 } as const
}

/**
 * Pure helper — retorna a className do container do card. TX-2 fix:
 * max-w-md mx-auto SEMPRE aplicado, sem prop pra override. Exported
 * pra testes.
 */
export const FULL_PAGE_CARD_CONTAINER_CLASS =
  'fixed inset-0 z-40 mx-auto flex max-w-md flex-col border-drift-border bg-drift-bg sm:border-x'

/**
 * Variante de seção: para acima da barra de navegação. z-[35]: acima do
 * card do feed (trilho z-30) e abaixo das telas cheias (z-40).
 */
export const FULL_PAGE_CARD_WITH_NAV_CLASS =
  'fixed inset-x-0 top-0 bottom-[calc(62px+max(env(safe-area-inset-bottom),8px))] z-[35] mx-auto flex max-w-md flex-col border-drift-border bg-drift-bg sm:border-x'

export function FullPageCard({
  onClose,
  title,
  headerRight,
  children,
  footer,
  ariaLabel,
  escDismissible = true,
  clickOutToClose = false,
  withNav = false,
}: FullPageCardProps) {
  // ESC global handler. Cleanup quando overlay desmonta.
  useEffect(() => {
    if (!escDismissible) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [escDismissible, onClose])

  // v3.1: voltar à esquerda (ícone, 44 px) quando não há ação própria
  // à direita; com headerRight (ex.: Compose "Cancelar"), ele manda.
  const right = headerRight ?? null
  const showBack = headerRight === undefined && !withNav

  // v3.1 (F112/F115): foco preso na tela e devolvido a quem abriu.
  const rootRef = useRef<HTMLDivElement | null>(null)
  useFocusTrap(rootRef)

  // Backdrop click handler — só dispara se clickOutToClose=true E o
  // event.target for o próprio container (não bubble de child).
  function handleBackdropClick(e: ReactMouseEvent<HTMLDivElement>) {
    if (!clickOutToClose) return
    if (e.target === e.currentTarget) onClose()
  }

  // Round 4 Fase B: tokenizado via MOTION.base (240ms) + reduced-motion
  // safe (substitui hardcoded `duration: 0.25, ease: easeOut`).
  const reduced = useReducedMotion()
  const transition = reduced ? { duration: 0 } : MOTION.base

  return (
    <m.div
      initial={reduced ? { opacity: 0.95 } : fullPageCardMotionInitial()}
      animate={fullPageCardMotionAnimate()}
      exit={reduced ? { opacity: 0 } : fullPageCardMotionExit()}
      transition={transition}
      className={withNav ? FULL_PAGE_CARD_WITH_NAV_CLASS : FULL_PAGE_CARD_CONTAINER_CLASS}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel ?? title}
      onClick={handleBackdropClick}
      ref={rootRef}
    >
      <header className="flex h-[52px] shrink-0 items-center gap-1.5 pl-1.5 pr-2.5 text-drift-text">
        {showBack ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={`voltar · fechar ${ariaLabel ?? title}`}
            className="flex h-11 w-11 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
          >
            <Icon name="voltar" />
          </button>
        ) : (
          <span className="w-2.5" />
        )}
        <h2
          className={`tracking-head flex-1 truncate font-display font-bold leading-none text-drift-text ${
            withNav ? 'pl-1.5 pt-3 text-[28px]' : 'text-[20px]'
          }`}
        >
          {title}
        </h2>
        {right}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>

      {footer && (
        <div className="shrink-0 border-t border-drift-border">{footer}</div>
      )}
    </m.div>
  )
}
