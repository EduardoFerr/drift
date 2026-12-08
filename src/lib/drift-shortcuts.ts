/**
 * Atalhos de teclado do feed (de-para v3.1 F113–F114, WCAG 2.1.4).
 *
 * D e S não agem sozinhos: abrem a confirmação "Dar drift? Enter confirma
 * · Esc cancela". Só Enter com a confirmação aberta grava. ↑ ↓ navegam
 * entre posts. Nada responde em campo de texto, com folha aberta ou com
 * os atalhos desligados em Ajustes.
 */

export type ShortcutConfirm = 'spread' | 'bury' | null

export interface ShortcutContext {
  enabled: boolean
  /** foco em input, textarea, select ou contenteditable */
  inTextField: boolean
  /** alguma folha/camada aberta por cima do feed */
  layerOpen: boolean
  confirm: ShortcutConfirm
}

export type ShortcutResult =
  | { type: 'none' }
  | { type: 'ask'; kind: 'spread' | 'bury' }
  | { type: 'commit'; kind: 'spread' | 'bury' }
  | { type: 'cancel' }

const NONE: ShortcutResult = { type: 'none' }

export function decideShortcut(key: string, ctx: ShortcutContext, mods: { ctrl?: boolean; meta?: boolean; alt?: boolean } = {}): ShortcutResult {
  if (!ctx.enabled || ctx.inTextField || ctx.layerOpen) return NONE
  if (mods.ctrl || mods.meta || mods.alt) return NONE
  if (ctx.confirm) {
    if (key === 'Enter') return { type: 'commit', kind: ctx.confirm }
    if (key === 'Escape') return { type: 'cancel' }
    // Outra tecla fecha a pergunta sem agir.
    return { type: 'cancel' }
  }
  if (key === 'd' || key === 'D') return { type: 'ask', kind: 'spread' }
  if (key === 's' || key === 'S') return { type: 'ask', kind: 'bury' }
  return NONE
}

export function isTextField(target: EventTarget | null): boolean {
  if (!target || typeof (target as HTMLElement).tagName !== 'string') return false
  const el = target as HTMLElement
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
}
