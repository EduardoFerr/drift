/**
 * Faixa ocre de status (de-para v3.1). Some quando está tudo certo.
 * Regra em lib/status-band.ts; aqui só os sinais e o desenho.
 */
import { useEffect, useState } from 'react'
import { statusBandState } from '../../lib/status-band'
import { useSyncStore } from '../../lib/sync'
import { useOutboxStore } from '../../lib/outbox'
import { useBootStore } from '../../lib/bootstrap'
import { OutboxIndicator } from '../Outbox/OutboxIndicator'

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

export function StatusBand({ onOpenStatus }: { onOpenStatus: () => void }) {
  const online = useOnline()
  const syncActive = useSyncStore((s) => s.active)
  const queued = useOutboxStore((s) => s.items.length)
  const degraded = useBootStore((s) => s.degradedReasons.length)
  const state = statusBandState({ online, syncActive, queued, degraded })
  if (!state) return null
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="status-band"
      className="mt-2 flex min-h-11 items-center gap-3 rounded-xl border-[1.5px] border-drift-warning bg-drift-surface px-3 text-[13px] text-drift-text"
    >
      <span className="flex-1">{state.text}</span>
      {queued > 0 && <OutboxIndicator />}
      <button
        type="button"
        onClick={onOpenStatus}
        className="min-h-11 px-2 font-semibold underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
      >
        Ver
      </button>
    </div>
  )
}
