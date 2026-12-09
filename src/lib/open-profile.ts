/**
 * Rodada 2 · item 4: tocar no autor abre o perfil dele.
 *
 * Contrato entre o card (AuthorChip, F1) e o App (F3), no mesmo padrão de
 * `OPEN_PATH_EVENT` (ReachPill): um CustomEvent no `window` com
 * `detail: { pub }` (chave hex). Quem ouve decide o que fazer (sem
 * identidade, nada; com identidade, empilha o ProfileScreen).
 */

export const OPEN_PROFILE_EVENT = 'drift:open-profile'

export interface OpenProfileDetail {
  /** Chave pública hex (64) do autor. */
  pub: string
}

export function openProfile(pub: string): void {
  if (typeof window === 'undefined' || !pub) return
  window.dispatchEvent(new CustomEvent<OpenProfileDetail>(OPEN_PROFILE_EVENT, { detail: { pub } }))
}
