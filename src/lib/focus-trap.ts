/**
 * Foco preso e devolvido (de-para v3.1, F112/F115).
 *
 * Uma pilha global de armadilhas: só a do topo reage ao Tab, então
 * folhas e telas empilhadas não brigam pelo foco. Ao abrir, o foco vai
 * para o primeiro elemento focável de dentro; ao fechar, volta para quem
 * abriu (o botão que o usuário tocou), se ele ainda estiver na página.
 *
 * Esc não é tratado aqui: o LayerRenderer já fecha só a camada do topo,
 * e cada primitiva mantém sua própria regra de Esc.
 */

export const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

const stack: HTMLElement[] = []

/** Elementos focáveis e visíveis dentro de `root`, na ordem do documento. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.hasAttribute('inert') && el.getAttribute('aria-hidden') !== 'true',
  )
}

/**
 * Próximo alvo do Tab dentro de `root`, ou null se o navegador pode
 * seguir sozinho. Puro, para testes.
 */
export function nextTabTarget(
  root: HTMLElement,
  active: Element | null,
  shift: boolean,
): HTMLElement | null {
  const els = focusables(root)
  if (els.length === 0) return root
  const first = els[0]!
  const last = els[els.length - 1]!
  if (!active || !root.contains(active)) return shift ? last : first
  if (shift && active === first) return last
  if (!shift && active === last) return first
  return null
}

/**
 * Ativa a armadilha em `root`. Retorna a função que desfaz e devolve o
 * foco a quem estava focado antes.
 */
export function trapFocus(root: HTMLElement): () => void {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
  stack.push(root)
  if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1')
  // `data-autofocus` (ex.: o título, com tabIndex -1) vence o primeiro
  // focável: numa tela que abre sozinha, focar um botão ("Pular") pinta o
  // anel de foco antes de qualquer tecla. O título leva o leitor de tela
  // ao começo sem anel visível.
  const preferred = root.querySelector<HTMLElement>('[data-autofocus]')
  const first = focusables(root)[0]
  ;(preferred ?? first ?? root).focus({ preventScroll: true })

  function onKey(e: KeyboardEvent) {
    if (e.key !== 'Tab' || stack[stack.length - 1] !== root) return
    const target = nextTabTarget(root, document.activeElement, e.shiftKey)
    if (target) {
      e.preventDefault()
      target.focus()
    }
  }
  document.addEventListener('keydown', onKey)

  return () => {
    document.removeEventListener('keydown', onKey)
    const i = stack.lastIndexOf(root)
    if (i >= 0) stack.splice(i, 1)
    if (opener && opener.isConnected && stack.length === 0) opener.focus({ preventScroll: true })
    else if (opener && opener.isConnected && stack[stack.length - 1]?.contains(opener)) opener.focus({ preventScroll: true })
  }
}

/** Para testes: quantas armadilhas estão ativas. */
export function trapDepth(): number {
  return stack.length
}
