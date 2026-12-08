/**
 * Drift e Sink com Desfazer (de-para v3.1 F25–F26).
 *
 * O toque em Drift ou Sink não assina na hora: agenda a ação por
 * `UNDO_WINDOW_MS`. Desfazer dentro da janela cancela sem publicar nada.
 * Uma segunda ação enquanto há outra pendente confirma a primeira na hora
 * (o pedido do usuário não se perde) e abre janela para a nova. Ao
 * esconder a página, a pendente é confirmada (`flush`).
 *
 * Puro: sem React, sem rede. `run` é quem assina e publica.
 */

export const UNDO_WINDOW_MS = 5000

export type DeferredKind = 'spread' | 'bury'

export interface PendingDeferred {
  kind: DeferredKind
  postId: string
  /** epoch ms em que a ação sai sozinha */
  dueAt: number
}

export interface DeferredDeps {
  run: (kind: DeferredKind, postId: string) => void
  onChange?: (pending: PendingDeferred | null) => void
  onUndo?: (pending: PendingDeferred) => void
  delayMs?: number
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (h: unknown) => void
}

export function createDeferredAction(deps: DeferredDeps) {
  const delay = deps.delayMs ?? UNDO_WINDOW_MS
  const now = deps.now ?? Date.now
  const setT = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const clearT = deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let pending: PendingDeferred | null = null
  let handle: unknown = null

  function emit() {
    deps.onChange?.(pending)
  }

  function commit(): void {
    if (!pending) return
    const p = pending
    pending = null
    if (handle !== null) clearT(handle)
    handle = null
    emit()
    deps.run(p.kind, p.postId)
  }

  return {
    schedule(kind: DeferredKind, postId: string): void {
      if (pending) commit()
      pending = { kind, postId, dueAt: now() + delay }
      handle = setT(commit, delay)
      emit()
    },
    /** Cancela a pendente. Retorna `true` se havia algo para desfazer. */
    undo(): boolean {
      if (!pending) return false
      const p = pending
      pending = null
      if (handle !== null) clearT(handle)
      handle = null
      emit()
      deps.onUndo?.(p)
      return true
    },
    /** Confirma já a pendente (página escondida, troca de identidade). */
    flush: commit,
    get pending(): PendingDeferred | null {
      return pending
    },
  }
}

export type DeferredAction = ReturnType<typeof createDeferredAction>
