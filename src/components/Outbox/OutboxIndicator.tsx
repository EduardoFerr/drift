/**
 * Indicador da fila de reenvio dentro da faixa de status (v3.1).
 *
 * Só existe quando a fila (`lib/outbox.ts`) tem itens: ícone da fila +
 * quantidade. Tocar abre a tela Fila (OutboxScreen, v3.1 12). Com N = 0
 * não renderiza nada.
 */
import { useEffect } from 'react'
import { useOutboxStore } from '../../lib/outbox'
import { Icon } from '../Brand/Brand'
import { openOutboxScreen, preloadOutboxScreen } from './outbox-layer'

export function OutboxIndicator() {
  const n = useOutboxStore((s) => s.items.length)
  const flushing = useOutboxStore((s) => s.flushing)
  // Fila com itens = a entrada para a tela existe: deixa o chunk pronto.
  useEffect(() => {
    if (n > 0) preloadOutboxScreen()
  }, [n])
  if (n === 0) return null

  const label = `${n} ${n === 1 ? 'item' : 'itens'} na fila de reenvio`
  return (
    <button
      type="button"
      onClick={openOutboxScreen}
      data-outbox-indicator="true"
      className="flex min-h-11 items-center gap-1.5 px-2 text-drift-text focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
      aria-label={`${label}, abrir fila`}
    >
      <span aria-hidden="true" className={flushing ? 'motion-safe:animate-pulse' : ''}>
        <Icon name="fila" size={18} />
      </span>
      <span aria-hidden="true" className="font-mono text-[13px] font-medium">
        {n}
      </span>
    </button>
  )
}
