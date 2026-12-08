/**
 * Aviso "Drift sai em 5 s · Desfazer" (de-para v3.1 F25–F26, telas 01e/01f).
 * role=status + aria-live: o leitor de tela anuncia sem tirar o foco.
 * Sink usa o mesmo aviso; nenhum número de sink aparece.
 */
import { useEffect, useState } from 'react'
import type { PendingDeferred } from '../../lib/deferred-action'

export function UndoToast({ pending, onUndo }: { pending: PendingDeferred | null; onUndo: () => void }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!pending) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [pending])
  const secs = pending ? Math.max(1, Math.ceil((pending.dueAt - now) / 1000)) : 0
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[168px] z-50 flex justify-center px-4"
    >
      {pending && (
        <div
          className="pointer-events-auto flex min-h-11 items-center gap-3 rounded-xl bg-drift-text py-1 pl-4 pr-1 text-drift-bg shadow-drift-lg"
          data-testid="undo-toast"
        >
          <span className="text-[14px] font-medium">
            {pending.kind === 'spread' ? 'Drift' : 'Sink'} sai em{' '}
            <span className="font-mono tabular-nums">{secs}</span> s
          </span>
          <button
            type="button"
            onClick={onUndo}
            className="min-h-11 rounded-lg px-3 text-[14px] font-semibold underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-bg"
          >
            Desfazer
          </button>
        </div>
      )}
    </div>
  )
}

/** Pergunta do teclado: "Dar drift? Enter confirma · Esc cancela" (tela 15). */
export function ShortcutConfirmPopover({ kind }: { kind: 'spread' | 'bury' | null }) {
  return (
    <div role="status" aria-live="assertive" className="pointer-events-none fixed inset-x-0 bottom-[232px] z-50 flex justify-center px-4">
      {kind && (
        <div className="rounded-xl border border-drift-border bg-drift-surface px-4 py-3 text-[14px] text-drift-text shadow-drift-lg" data-testid="shortcut-confirm">
          <span className="font-semibold">{kind === 'spread' ? 'Dar drift?' : 'Dar sink?'}</span>{' '}
          <span className="text-drift-muted">Enter confirma · Esc cancela</span>
        </div>
      )}
    </div>
  )
}
