/**
 * Aviso discreto "o post ficou na fila" (UX v3.1, item 2).
 *
 * Substitui o `dialog.alert('Post na fila')`, que bloqueava a tela e só
 * repetia o que o compositor já tinha dito. É um `role=status` (o leitor
 * de tela anuncia sem tirar o foco), some sozinho e tem o atalho para a
 * fila. Nenhum toque é obrigatório.
 */
import { useEffect } from 'react'

export type QueuedReason = 'offline' | 'timeout' | 'rejected'

export const QUEUED_NOTICE_MS = 6_000

/** O que ficou na fila: o texto muda entre post e Drift (revisão A1). */
export type QueuedWhat = 'post' | 'drift'

export function queuedNoticeText(reason: QueuedReason, what: QueuedWhat = 'post'): string {
  if (what === 'drift') {
    if (reason === 'offline') return 'Sem conexão. O Drift ficou na fila de reenvio e sai sozinho quando a rede voltar.'
    if (reason === 'rejected') return 'Os relays não aceitaram o Drift. Ele ficou na fila de reenvio.'
    return 'A rede não respondeu. O Drift ficou na fila de reenvio e sai sozinho quando ela voltar.'
  }
  if (reason === 'offline') return 'Sem conexão. O post ficou na fila de reenvio e sai sozinho quando a rede voltar.'
  if (reason === 'rejected') return 'Os relays não aceitaram o post. Ele ficou na fila de reenvio.'
  return 'A rede não respondeu. O post ficou na fila de reenvio e sai sozinho quando ela voltar.'
}

export function QueuedNotice({
  reason,
  what = 'post',
  onOpenQueue,
  onDone,
}: {
  reason: QueuedReason | null
  what?: QueuedWhat
  onOpenQueue: () => void
  onDone: () => void
}) {
  useEffect(() => {
    if (!reason) return
    const t = setTimeout(onDone, QUEUED_NOTICE_MS)
    return () => clearTimeout(t)
  }, [reason, onDone])
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[168px] z-50 flex justify-center px-4"
    >
      {reason && (
        <div
          className="pointer-events-auto flex min-h-11 max-w-md items-center gap-2 rounded-xl bg-drift-text py-1 pl-4 pr-1 text-drift-bg shadow-drift-lg"
          data-testid="queued-notice"
        >
          <span className="text-[14px] font-medium leading-snug">{queuedNoticeText(reason, what)}</span>
          <button
            type="button"
            onClick={() => {
              onDone()
              onOpenQueue()
            }}
            className="min-h-11 flex-none rounded-lg px-3 text-[14px] font-semibold underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-bg"
          >
            Ver fila
          </button>
        </div>
      )}
    </div>
  )
}
