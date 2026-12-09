/**
 * NavBar — primitive de bottom-nav com plus central (V3.3).
 *
 * Layout horizontal: 3 slots — left action(s), botão central + (compose),
 * right action(s). Botão central é disco 48×48 com glow accent e
 * `whileTap` scale 0.95 (framer-motion).
 *
 * Visual (alinhado ao mockup v0.7):
 * - Container fixed bottom-0, bg drift-bg/95 backdrop-blur-sm,
 *   border-top drift-border, padding 12px
 * - Plus central: 48×48 rounded-full bg drift-accent text drift-bg,
 *   shadow [0_0_22px_rgba(232,255,90,0.22)] (glow accent)
 * - Side buttons: SVG icon 20×20 + label DM Mono text-[12px]
 *   uppercase tracking-widest text-drift-muted
 * - Hover: text-drift-text + scale 1.02
 *
 * Composição esperada:
 *
 *   <NavBar
 *     left={[{ icon: <MapIcon />, label: 'mapa', onClick: openMap }]}
 *     right={[{ icon: <SettingsIcon />, label: 'settings', onClick: openSettings }]}
 *     onCompose={openComposer}
 *   />
 *
 * Status: adotado em V8 (App.tsx:1446) como bottom-nav primary. Suporta
 * slim mode (slide-off animado quando view-mode = slim, ex.: overlays
 * fullscreen). Long-press 3s no botão MAPA dispara MapExplainerCard
 * (V_2026-05-22). Histórico: docstring antigo dizia "ZERO CONSUMER em
 * V3.3" — stale (~3 sprints atrás). Atualizado em 2026-05-23 (Barney
 * audit dead-UX §comentários stale).
 */

import type { ReactNode } from 'react'
// `m` é o primitive leve do framer-motion (LazyMotion). Features via main.tsx.
import { m } from 'framer-motion'
import { useLongPress, LONG_PRESS_MS } from '../../hooks/useLongPress'
import { Icon } from '../Brand/Brand'

export interface NavAction {
  /** Ícone (SVG component ou emoji em ReactNode). */
  icon: ReactNode
  /** Label DM Mono curto (recomendado ≤ 8 chars). */
  label: string
  /** Click handler. */
  onClick: () => void
  /**
   * Long-press handler (3s). V_2026-05-22 — usado pra abrir
   * MapExplainerCard no botão MAPA. Tap continua disparando onClick
   * normalmente. Quando ausente, NavBtn é só tap.
   */
  onLongPress?: () => void
  /** Variante visual ativa (ex.: aba selecionada). Default false. */
  active?: boolean
  /** aria-label se label não for descritivo o suficiente. */
  ariaLabel?: string
}

export interface NavBarProps {
  /** Ações do lado esquerdo do plus. Recomendado 1-2 itens. */
  left: NavAction[]
  /** Ações do lado direito do plus. Recomendado 1-2 itens. */
  right: NavAction[]
  /** Handler do botão central + (compose). */
  onCompose: () => void
  /** aria-label do plus button. Default 'criar post'. */
  composeAriaLabel?: string
  /**
   * Slim mode (2026-05-17): quando true, NavBar desliza off-screen
   * (translateY 110%) com spring suave, liberando viewport pro card.
   * Toggled via long-press 5s no PostViewer (`useViewModeStore`).
   * `inert` attribute desabilita focus + interaction quando hidden.
   */
  slim?: boolean
}

export function NavBar({
  left,
  right,
  onCompose,
  composeAriaLabel = 'criar post',
  slim = false,
}: NavBarProps) {
  return (
    <m.nav
      role="navigation"
      aria-label="navegação principal"
      // mx-auto + max-w-md alinha com o app centrado (App.tsx root).
      // Em mobile, max-w-md > viewport → ocupa toda largura
      // (comportamento original preservado). User feedback 2026-05-08.
      className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-md border-t border-drift-line bg-drift-bg pb-[max(env(safe-area-inset-bottom),8px)] pt-2 sm:border-x"
      // Slim: slide off-screen com spring. Mantém aria-hidden+inert quando
      // off-screen pra screen readers + keyboard nav não acharem botões.
      animate={{ y: slim ? '110%' : '0%' }}
      transition={{ type: 'spring', stiffness: 260, damping: 30, mass: 0.8 }}
      aria-hidden={slim || undefined}
      // @ts-expect-error -- inert é HTML attribute valid mas tipos React 18 não cobrem
      inert={slim ? '' : undefined}
    >
      <div className="flex items-start justify-around">
        {left.map((a, i) => (
          <NavBtn key={`l-${i}`} action={a} />
        ))}

        {/* v3.1: "Novo" é contorno, não vermelho (vermelho é só Drift). */}
        <button
          type="button"
          onClick={onCompose}
          aria-label={composeAriaLabel}
          className="flex min-h-11 min-w-11 shrink-0 items-start justify-center pt-px focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
        >
          <span className="flex h-[34px] w-[46px] items-center justify-center rounded-[11px] text-drift-text shadow-[inset_0_0_0_1.5px_var(--drift-text)]">
            <Icon name="criar" size={20} />
          </span>
        </button>

        {right.map((a, i) => (
          <NavBtn key={`r-${i}`} action={a} />
        ))}
      </div>
    </m.nav>
  )
}

function NavBtn({ action }: { action: NavAction }) {
  // Long-press opcional. Quando action.onLongPress não fornecido,
  // hook fica disabled e handlers viram no-op (zero overhead).
  const lp = useLongPress({
    onLongPress: action.onLongPress ?? (() => undefined),
    disabled: !action.onLongPress,
  })
  return (
    <button
      type="button"
      onClick={action.onClick}
      {...lp.handlers}
      aria-label={action.ariaLabel ?? action.label}
      aria-current={action.active ? 'page' : undefined}
      className={`relative flex min-h-11 min-w-14 flex-col items-center gap-[3px] overflow-hidden rounded-lg px-1 text-[11px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text ${
        action.active ? 'font-semibold text-drift-text' : 'font-medium text-drift-muted hover:text-drift-text'
      }`}
    >
      <span className="leading-none">{action.icon}</span>
      <span>{action.label}</span>
      {/* Ripple feedback durante long-press (só monta se hook ativo). */}
      {lp.pressing && lp.pressOrigin && (
        <span
          className="ripple-wave"
          aria-hidden="true"
          style={{
            left: lp.pressOrigin.x,
            top: lp.pressOrigin.y,
            animationDuration: `${LONG_PRESS_MS}ms`,
          }}
        />
      )}
    </button>
  )
}
