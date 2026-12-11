/**
 * Faixa ocre de status (de-para v3.1). Some quando está tudo certo.
 * Regra em lib/status-band.ts; aqui só os sinais e o desenho.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { statusBandState, syncGraceMs } from '../../lib/status-band'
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

/**
 * true depois de o sync ficar inativo pela tolerância seguida: 20 s na
 * abertura (até o primeiro relay responder), 8 s depois (`syncGraceMs`).
 */
function useSyncGraceOver(syncActive: boolean): boolean {
  const [over, setOver] = useState(false)
  const everActive = useRef(false)
  useEffect(() => {
    if (syncActive) {
      everActive.current = true
      setOver(false)
      return
    }
    const t = setTimeout(() => setOver(true), syncGraceMs(everActive.current))
    return () => clearTimeout(t)
  }, [syncActive])
  return over
}

/**
 * A faixa flutua sobre o topo do card (sem empurrar o feed — CLS, PR #8).
 * Quem tem controle no topo do card (o "⋯" do PostViewer) lê isto e
 * desce enquanto a faixa aparece, para não ficar coberto.
 *
 * `bottom`: borda de baixo da faixa em posição de LAYOUT (soma de
 * offsetTop, ignora transform — o header desliza no modo slim). A moldura
 * do feed (FeedCardFrame) usa isto para calcular quanto do card a faixa
 * cobre.
 */
export const useStatusBandShown = create<{ shown: boolean; bottom: number }>(() => ({ shown: false, bottom: 0 }))

/** Topo do elemento em posição de layout (sem transforms). */
export function layoutTop(el: HTMLElement): number {
  let y = 0
  let e: HTMLElement | null = el
  while (e) {
    y += e.offsetTop
    e = e.offsetParent as HTMLElement | null
  }
  return y
}

export function StatusBand({ onOpenStatus }: { onOpenStatus: () => void }) {
  const online = useOnline()
  const syncActive = useSyncStore((s) => s.active)
  const queued = useOutboxStore((s) => s.items.length)
  const degraded = useBootStore((s) => s.degradedReasons.length)
  const syncGraceOver = useSyncGraceOver(syncActive)
  const state = statusBandState({ online, syncActive, syncGraceOver, queued, degraded })
  const shown = state !== null
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    useStatusBandShown.setState({ shown })
    return () => useStatusBandShown.setState({ shown: false })
  }, [shown])
  // A altura muda com o texto (2 linhas em 320 px); mede antes de pintar.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => useStatusBandShown.setState({ bottom: layoutTop(el) + el.offsetHeight })
    update()
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    ro?.observe(el)
    window.addEventListener('resize', update)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [shown])
  if (!state) return null
  return (
    <div
      ref={ref}
      role="status"
      aria-live="polite"
      data-testid="status-band"
      className="pointer-events-auto mt-2 flex min-h-11 items-center gap-3 rounded-xl border-[1.5px] border-drift-warning bg-drift-surface px-3 text-[13px] text-drift-text"
    >
      <span className="flex-1">{state.text}</span>
      {queued > 0 && <OutboxIndicator />}
      <button
        type="button"
        onClick={onOpenStatus}
        className="min-h-11 min-w-11 px-2 font-semibold underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text"
      >
        Ver
      </button>
    </div>
  )
}
