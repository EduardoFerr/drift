/**
 * Fila de reenvio (v3.1, tela 12).
 *
 * Itens já assinados e salvos no aparelho (lib/outbox.ts). Saem sozinhos
 * quando a conexão volta, na ordem em que foram feitos. Cada item tem
 * "Tentar agora" e "Descartar" (descartar pede confirmação). Reenviar usa
 * o MESMO evento assinado: um item nunca sai duas vezes.
 *
 * Entradas: botão "Ver" da faixa de status quando há fila, a linha "Fila
 * de reenvio" em Ajustes e o indicador da faixa (OutboxIndicator). Abra
 * com `openOutboxScreen()` (camada `outbox`).
 */
import { useEffect, useState } from 'react'
import { discard, flushOutbox, useOutboxStore, type OutboxItem } from '../../lib/outbox'
import { DRIFT_KIND } from '../../config/constants'
import { pushLayer } from '../../lib/layer-stack'
import { dialog } from '../../lib/dialog'
import { FullPageCard } from '../UI/FullPageCard'
import { Icon, type IconName } from '../Brand/Brand'

/** Rótulo e ícone do item pela kind do evento assinado. */
export function outboxKindInfo(kind: number): { label: string; icon: IconName } {
  switch (kind) {
    case DRIFT_KIND.POST:
      return { label: 'Post', icon: 'criar' }
    case DRIFT_KIND.SPREAD:
      return { label: 'Drift', icon: 'drift' }
    case DRIFT_KIND.BURY:
      return { label: 'Sink', icon: 'sink' }
    case 1111:
      return { label: 'Comentário', icon: 'conversa' }
    default:
      return { label: 'Evento', icon: 'fila' }
  }
}

/** "há 4 min" a partir de um timestamp em ms. */
export function queuedAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return 'agora'
  const m = Math.round(s / 60)
  if (m < 60) return `há ${m} min`
  const h = Math.round(m / 60)
  if (h < 24) return `há ${h} h`
  return `há ${Math.round(h / 24)} d`
}

/** Texto da faixa no topo da tela: "Sem conexão · 3 itens na fila". */
export function outboxBannerText(n: number, online: boolean): string {
  const fila = `${n} ${n === 1 ? 'item' : 'itens'} na fila`
  return online ? fila : `Sem conexão · ${fila}`
}

export const OUTBOX_LAYER_ID = 'outbox'

/** Abre a tela Fila como camada (Esc e voltar fecham). */
export function openOutboxScreen(): void {
  pushLayer({ id: OUTBOX_LAYER_ID, component: OutboxScreen })
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

export async function confirmDiscard(id: string): Promise<boolean> {
  const ok = await dialog.confirm(
    'O item sai da fila e não será publicado. Isso não pode ser desfeito.',
    { title: 'Descartar da fila?', dangerous: true, okLabel: 'Descartar', cancelLabel: 'Manter' },
  )
  if (ok) await discard(id)
  return ok
}

function Row({ item, busy, first }: { item: OutboxItem; busy: boolean; first: boolean }) {
  const { label, icon } = outboxKindInfo(item.kind)
  return (
    <li
      data-outbox-item={item.id}
      className={`px-3.5 pt-3 ${first ? '' : 'border-t border-drift-line'}`}
    >
      <div className="flex items-center gap-2 text-drift-text">
        <Icon name={icon} size={18} />
        <span className="font-sans text-[14px] font-semibold">{label}</span>
        <span className="ml-auto font-sans text-[12px] text-drift-muted">{queuedAgo(item.queuedAt)}</span>
      </div>
      <div className="mt-1 truncate font-sans text-[13px] text-drift-body">{item.preview}</div>
      {item.lastError && (
        <div className="sr-only">Último erro: {item.lastError}</div>
      )}
      <div className="-ml-2 flex gap-1 font-sans text-[13px] font-semibold">
        <button
          type="button"
          disabled={busy}
          onClick={() => void flushOutbox(item.id)}
          className="min-h-11 px-2 text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40"
        >
          Tentar agora
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void confirmDiscard(item.id)}
          className="min-h-11 px-2 text-drift-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text disabled:opacity-40"
        >
          Descartar
        </button>
      </div>
    </li>
  )
}

export function OutboxScreen({ onClose }: { onClose: () => void }) {
  const items = useOutboxStore((s) => s.items)
  const flushing = useOutboxStore((s) => s.flushing)
  const online = useOnline()
  const n = items.length

  return (
    <FullPageCard
      onClose={onClose}
      title="Fila de reenvio"
      footer={
        n > 0 ? (
          <div className="px-4 pb-[30px] pt-3">
            <button
              type="button"
              disabled={flushing}
              onClick={() => void flushOutbox()}
              className="flex min-h-12 w-full items-center justify-center rounded-[14px] bg-drift-text px-3.5 font-sans text-[15px] font-semibold text-drift-bg focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text focus-visible:ring-offset-2 focus-visible:ring-offset-drift-bg disabled:opacity-60"
            >
              {flushing ? 'Reenviando…' : 'Tentar tudo agora'}
            </button>
          </div>
        ) : undefined
      }
    >
      {n === 0 ? (
        <div role="status" className="px-4 pt-2">
          <p className="tracking-head font-display text-[20px] font-semibold text-drift-text">A fila está vazia.</p>
          <p className="mt-2 font-sans text-[14px] leading-[1.5] text-drift-body">
            Tudo o que você fez já saiu para a rede.
          </p>
        </div>
      ) : (
        <div className="pb-4">
          <div
            role="status"
            aria-live="polite"
            className="mx-3 mb-2.5 flex min-h-11 items-center gap-2.5 rounded-xl bg-drift-surface px-3 font-sans text-[13px] font-medium text-drift-text ring-[1.5px] ring-inset ring-drift-warning"
          >
            <span className="text-drift-warning">
              <Icon name="rede" size={18} />
            </span>
            <span className="flex-1">{outboxBannerText(n, online)}</span>
          </div>
          <p className="mx-4 mb-2.5 font-sans text-[14px] leading-[1.5] text-drift-body">
            Já estão assinados e salvos aqui. Saem sozinhos quando a conexão voltar, na ordem em que você fez.
          </p>
          <ul
            aria-label="itens na fila"
            className="mx-3 overflow-hidden rounded-2xl bg-drift-surface ring-1 ring-inset ring-drift-line"
          >
            {items.map((it, i) => (
              <Row key={it.id} item={it} busy={flushing} first={i === 0} />
            ))}
          </ul>
          <p className="mx-4 mt-2.5 font-sans text-[12px] leading-[1.45] text-drift-muted">
            Descartar pede confirmação. Um item nunca sai duas vezes.
          </p>
        </div>
      )}
    </FullPageCard>
  )
}
