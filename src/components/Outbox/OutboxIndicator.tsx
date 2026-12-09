/**
 * Indicador de posts pendentes de reenvio (issue #5).
 *
 * Aparece no topo sempre que a fila (`lib/outbox.ts`) tem itens: "↻ N".
 * Tocar abre a lista com trecho do post, tentativas, último erro e as
 * ações "tentar agora" / "descartar".
 */
import { useState } from 'react'
import { discard, flushOutbox, useOutboxStore } from '../../lib/outbox'
import { FullPageCard } from '../UI/FullPageCard'
import { DriftButton } from '../UI/DriftButton'
import { dialog } from '../../lib/dialog'

function when(ms: number | null): string {
  if (!ms) return '—'
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (s < 60) return `há ${s}s`
  const m = Math.round(s / 60)
  if (m < 60) return `há ${m} min`
  return `há ${Math.round(m / 60)} h`
}

export function OutboxIndicator() {
  const items = useOutboxStore((s) => s.items)
  const flushing = useOutboxStore((s) => s.flushing)
  const [open, setOpen] = useState(false)
  const n = items.length
  if (n === 0 && !open) return null

  const label = `${n} ${n === 1 ? 'post pendente' : 'posts pendentes'} de reenvio`

  async function handleDiscard(id: string) {
    const ok = await dialog.confirm(
      'O post sai da fila e não será publicado. Isso não pode ser desfeito.',
      { title: 'descartar post pendente', dangerous: true, okLabel: 'descartar' },
    )
    if (ok) await discard(id)
  }

  return (
    <>
      {n > 0 && (
        <button
          onClick={() => setOpen(true)}
          className="flex items-center gap-1 whitespace-nowrap font-sans text-[10px] uppercase tracking-[1px] text-drift-warning transition-opacity hover:opacity-80 focus:outline-none focus-visible:ring-1 focus-visible:ring-drift-accent2"
          title={`${label} — toque pra ver`}
          aria-label={`${label} — abrir fila`}
        >
          <span aria-hidden="true" className={flushing ? 'animate-spin' : ''}>
            ↻
          </span>
          <span aria-hidden="true">{n}</span>
        </button>
      )}

      {open && (
        <FullPageCard onClose={() => setOpen(false)} title="fila de reenvio" ariaLabel="fila de reenvio">
          <div className="space-y-3 px-4 py-5 font-sans text-[12px]">
            <p className="px-1 text-[11px] text-drift-muted">
              posts que nenhum relay aceitou ainda. o drift reenvia sozinho quando a
              conexão volta (e a cada 30 s). o post já está assinado: reenviar não
              cria duplicata.
            </p>
            {n === 0 ? (
              <p className="px-1 text-drift-text">nenhum post pendente. ✓</p>
            ) : (
              <>
                <ul className="space-y-2" aria-label="posts pendentes">
                  {items.map((it) => (
                    <li
                      key={it.id}
                      className="space-y-2 rounded-xl border border-drift-border/40 bg-drift-surface/40 px-4 py-3"
                    >
                      <div className="line-clamp-3 text-drift-text">{it.preview}</div>
                      <div className="text-[10px] text-drift-muted">
                        na fila {when(it.queuedAt)} · {it.attempts}{' '}
                        {it.attempts === 1 ? 'tentativa' : 'tentativas'} · última{' '}
                        {when(it.lastAttemptAt)}
                      </div>
                      {it.lastError && (
                        <div className="break-words text-[10px] text-drift-warning/90">
                          último erro: {it.lastError}
                        </div>
                      )}
                      <div className="flex gap-2">
                        <DriftButton
                          variant="ghost"
                          size="sm"
                          disabled={flushing}
                          onClick={() => void flushOutbox(it.id)}
                        >
                          tentar agora
                        </DriftButton>
                        <DriftButton
                          variant="danger"
                          size="sm"
                          disabled={flushing}
                          onClick={() => void handleDiscard(it.id)}
                        >
                          descartar
                        </DriftButton>
                      </div>
                    </li>
                  ))}
                </ul>
                <DriftButton
                  variant="primary"
                  size="sm"
                  disabled={flushing}
                  onClick={() => void flushOutbox()}
                  className="w-full"
                >
                  {flushing ? 'reenviando…' : 'tentar todos agora'}
                </DriftButton>
              </>
            )}
          </div>
        </FullPageCard>
      )}
    </>
  )
}
