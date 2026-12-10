/**
 * Painel de tempo v3.1 (05a/05b, 06b): ▶ de 44 px + barra com alça.
 * Substitui o TimelineScrubber pequeno do mapa antigo.
 *
 * ▶ anima o cursor de 0 a 1 em PLAY_MS; a barra é um `<input type=range>`
 * nativo (teclado e leitor de tela de graça). Com `prefers-reduced-motion`
 * não há animação: o ▶ some e o mapa fica estático no fim, só a barra.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useReducedMotion } from 'framer-motion'
import { Icon } from '../Brand/Brand'
import { FOCUS_RING } from './ScreenShell'

export const PLAY_MS = 6000

/** Relógio do painel: cursor [0,1], play/pause, respeita reduced-motion. */
export function usePlayCursor(initial = 1): {
  cursor: number
  setCursor: (v: number) => void
  playing: boolean
  toggle: () => void
  reduced: boolean
} {
  const reduced = !!useReducedMotion()
  const [cursor, setCursorState] = useState(initial)
  const [playing, setPlaying] = useState(false)
  const raf = useRef<number | null>(null)
  const cursorRef = useRef(initial)
  cursorRef.current = cursor

  useEffect(() => {
    if (!playing || reduced) return
    let last = performance.now()
    const tick = (now: number) => {
      const next = Math.min(1, cursorRef.current + (now - last) / PLAY_MS)
      last = now
      setCursorState(next)
      if (next >= 1) {
        setPlaying(false)
        return
      }
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current)
    }
  }, [playing, reduced])

  useEffect(() => {
    if (reduced) { setPlaying(false); setCursorState(1) }
  }, [reduced])

  return {
    cursor: reduced ? 1 : cursor,
    setCursor: (v) => { setPlaying(false); setCursorState(Math.min(1, Math.max(0, v))) },
    playing,
    toggle: () => {
      if (reduced) return
      if (!playing && cursorRef.current >= 1) setCursorState(0)
      setPlaying((p) => !p)
    },
    reduced,
  }
}

export function MapTimeline({
  cursor,
  onCursor,
  playing,
  onToggle,
  reduced,
  startLabel,
  endLabel,
  sliderLabel,
  valueText,
  children,
}: {
  cursor: number
  onCursor: (v: number) => void
  playing: boolean
  onToggle: () => void
  reduced: boolean
  startLabel: ReactNode
  endLabel: ReactNode
  sliderLabel: string
  valueText: string
  children?: ReactNode
}) {
  return (
    <div className="mx-3 mt-2.5 rounded-2xl bg-drift-surface px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--drift-line,var(--drift-border))]">
      <div className="flex items-center gap-3">
        {!reduced && (
          <button
            type="button"
            onClick={onToggle}
            aria-label={playing ? 'Pausar' : 'Reproduzir no tempo'}
            aria-pressed={playing}
            className={`flex h-11 w-11 flex-none items-center justify-center rounded-full bg-drift-text text-drift-bg ${FOCUS_RING} focus-visible:ring-offset-2`}
          >
            {playing ? (
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
                <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
              </svg>
            ) : (
              <Icon name="play" size={18} />
            )}
          </button>
        )}
        <div className="min-w-0 flex-1">
          <input
            type="range"
            min={0}
            max={1000}
            step={1}
            value={Math.round(cursor * 1000)}
            onChange={(e) => onCursor(Number(e.target.value) / 1000)}
            aria-label={sliderLabel}
            aria-valuetext={valueText}
            className="drift-v31-range"
            style={{ ['--fill' as string]: String(cursor) }}
          />
          <div className="-mt-1 flex justify-between gap-2 text-[12px] font-medium text-drift-muted">
            <span>{startLabel}</span>
            <span className="text-drift-text">{endLabel}</span>
          </div>
        </div>
      </div>
      {children && <div className="mt-2 text-[13px] font-medium text-drift-body">{children}</div>}
    </div>
  )
}
