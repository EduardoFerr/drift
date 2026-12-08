/**
 * Pílula de alcance (v3.1): "214 espalharam · 31 cidades ›". Abre o
 * caminho do post. Sem nenhum número de sink.
 */
import { useEffect, useState } from 'react'
import { DriftSymbol } from '../Brand/Brand'
import { loadPostReach, reachCitiesLabel, reachPeopleLabel, type PostReach } from '../../lib/post-reach'

export const OPEN_PATH_EVENT = 'drift:open-path'

export function openPostPath(postId: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_PATH_EVENT, { detail: { postId } }))
}

export function ReachPill({ postId, spreads, overImage }: { postId: string; spreads: number; overImage?: boolean }) {
  const [reach, setReach] = useState<PostReach | null>(null)
  useEffect(() => {
    let alive = true
    loadPostReach(postId)
      .then((r) => alive && setReach(r))
      .catch(() => alive && setReach(null))
    return () => {
      alive = false
    }
  }, [postId, spreads])

  const people = reach?.people ?? spreads
  const cities = reach?.cities ?? 0
  const look = overImage
    ? 'bg-black/40 text-white backdrop-blur-md'
    : 'bg-drift-surf2 text-drift-text'
  return (
    <button
      type="button"
      data-testid="reach-pill"
      data-no-longpress="true"
      // o card é área de gesto (SwipeHandler): sem isto o toque vira
      // arrasto e o clique nunca chega (mesmo cuidado do "Chegou por")
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation()
        openPostPath(postId)
      }}
      className={`pointer-events-auto inline-flex min-h-9 max-w-full items-center gap-[7px] whitespace-nowrap rounded-full py-0 pl-2 pr-3 text-[13px] font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text ${look}`}
      style={{ touchAction: 'manipulation' }}
      aria-label={`${people} ${reachPeopleLabel(people)}${cities > 0 ? `, ${cities} ${reachCitiesLabel(cities)}` : ''}. Ver o caminho deste post`}
    >
      <DriftSymbol size={16} ink="currentColor" />
      <span aria-hidden="true">
        <b className="font-mono font-semibold">{people}</b> {reachPeopleLabel(people)}
        {cities > 0 && (
          <>
            {' · '}
            <b className="font-mono font-semibold">{cities}</b> {reachCitiesLabel(cities)}
          </>
        )}{' '}
        <span className="opacity-60">›</span>
      </span>
    </button>
  )
}
