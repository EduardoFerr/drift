/**
 * Aviso "Drift sai em 5 s · Desfazer" (de-para v3.1 F25–F26, telas 01e/01f).
 * role=status + aria-live: o leitor de tela anuncia sem tirar o foco.
 * Sink usa o mesmo aviso; nenhum número de sink aparece.
 */
import { useEffect, useState } from 'react'
import type { PendingDeferred } from '../../lib/deferred-action'
import { NEW_ACCOUNT_DRIFT_NOTE } from '../../lib/vote-rules'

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
            <span className="font-sans tabular-nums">{secs}</span> s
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

/** Drift que acabou de sair. `key` muda a cada envio (reinicia o tempo). */
export interface DriftSent {
  key: number
  /** O Drift desta conta ainda não entra no "espalharam" (conta nova). */
  newAccount: boolean
}

/**
 * Exercício em produção (B3): seguir sozinho pesa 0,5 e o feed pede 0,8,
 * então quem só segue você NÃO vê o Drift em Seguindo / Boca a boca. Só
 * quem tem laço de confiança com você. O texto diz isso, sem prometer mais.
 */
export const DRIFT_SENT_TEXT = 'Drift enviado. O post segue para quem confia em você.'
/** Quanto o aviso fica: curto como um "Repostado"; mais com a nota da conta nova. */
export const DRIFT_SENT_MS = 4000
export const DRIFT_SENT_NEW_ACCOUNT_MS = 8000

/**
 * Confirmação depois da janela de Desfazer (item 1 da revisão de UX):
 * como o "Repostado" do Threads/X, sem número nem placar. Não bloqueia:
 * some sozinho e não tira o foco (role=status). Conta nova recebe a
 * explicação de por que o "espalharam" não sobe, com "Entender ›".
 */
export function DriftSentToast({
  sent,
  onDone,
  onExplain,
}: {
  sent: DriftSent | null
  onDone: () => void
  onExplain: () => void
}) {
  useEffect(() => {
    if (!sent) return
    const t = setTimeout(onDone, sent.newAccount ? DRIFT_SENT_NEW_ACCOUNT_MS : DRIFT_SENT_MS)
    return () => clearTimeout(t)
    // onDone é recriada a cada render do pai; o tempo conta por envio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sent?.key])
  return (
    <div
      role="status"
      aria-live="polite"
      // À esquerda do trilho (Drift/Sink/Conversa, 50 px à direita): o
      // aviso não cobre o próprio botão "Drift dado" que ele confirma.
      className="pointer-events-none fixed inset-x-0 bottom-[150px] z-50 mx-auto flex max-w-md justify-start pl-4 pr-[84px]"
    >
      {sent && (
        <div
          className="pointer-events-auto flex max-w-[360px] items-start gap-2.5 rounded-xl bg-drift-text py-2.5 pl-3.5 pr-3.5 text-drift-bg shadow-drift-lg"
          data-testid="drift-sent-toast"
        >
          <span aria-hidden="true" className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-drift-red text-drift-on-red">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12.5 10 17 19 7" />
            </svg>
          </span>
          <div className="min-w-0 flex-1 py-0.5 text-[14px] leading-[1.4]">
            <p className="font-semibold">{DRIFT_SENT_TEXT}</p>
            {sent.newAccount && (
              <>
                <p className="mt-1 text-[13px] opacity-90">{NEW_ACCOUNT_DRIFT_NOTE}</p>
                <button
                  type="button"
                  onClick={onExplain}
                  className="-mb-1.5 -ml-2 min-h-11 rounded-lg px-2 text-[14px] font-semibold underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-bg"
                >
                  Entender ›
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
