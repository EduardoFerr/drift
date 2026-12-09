/**
 * "Por que está aqui" (v3.1 · 02c). Folha aberta pelo menu do post.
 * Texto vem de `lib/why-here.ts`; aqui só carrega os dados locais
 * (quando quem trouxe deu drift; quantas pessoas seguidas deram drift)
 * e desenha. Nada sai do aparelho.
 */
import { useEffect, useState } from 'react'
import { Icon } from '../Brand/Brand'
import { SlideUpOverlay } from '../UI/SlideUpOverlay'
import { useSheetEscape } from './useSheetEscape'
import { db } from '../../lib/db'
import { useFollowsStore } from '../../lib/follows'
import { useLensStore } from '../../lib/trust-lens'
import { whyHereLines } from '../../lib/why-here'
import { timeAgoCompact } from './SubpostLayout'

const BTN =
  'flex min-h-12 w-full items-center justify-center rounded-xl border border-drift-line bg-drift-surface px-4 text-[15px] font-semibold text-drift-text transition-colors hover:bg-drift-surf2 focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text'

export interface WhyHereSheetProps {
  postId: string
  authorPub: string
  authorFirst: string
  viaPub: string | null
  viaName: string | null
  onOpenLens: () => void
  onNoBring: () => void
  onClose: () => void
}

export function WhyHereSheet({ postId, authorPub, authorFirst, viaPub, viaName, onOpenLens, onNoBring, onClose }: WhyHereSheetProps) {
  useSheetEscape(onClose)
  const following = useFollowsStore((s) => s.following)
  const strength = useLensStore((s) => s.strength)
  const [viaAt, setViaAt] = useState<number | null>(null)
  const [followsDrifted, setFollowsDrifted] = useState(0)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const rows = await db.exec<{ spreader_pub: string; created_at: number }>(
          `SELECT spreader_pub, created_at FROM spreads WHERE post_id = ? LIMIT 500`,
          [postId],
        )
        if (!alive) return
        setFollowsDrifted(rows.filter((r) => following.has(r.spreader_pub)).length)
        const via = viaPub ? rows.find((r) => r.spreader_pub === viaPub) : undefined
        setViaAt(via ? via.created_at : null)
      } catch {
        /* sem dados locais: o texto cai no caso genérico */
      }
    })()
    return () => {
      alive = false
    }
  }, [postId, viaPub, following])

  const lines = whyHereLines({
    viaName,
    followsVia: viaPub ? following.has(viaPub) : false,
    viaAgo: viaAt ? timeAgoCompact(viaAt) : null,
    followsAuthor: following.has(authorPub),
    authorFirst,
    lensStrength: strength,
    followsDrifted,
  })

  return (
    <SlideUpOverlay variant="bottom-sheet" dragToDismiss dragHandleVisible onClose={onClose} ariaLabel="Por que está aqui">
      <div className="px-4 pb-[max(16px,env(safe-area-inset-bottom))] font-sans" data-testid="why-here-sheet">
        <h2 className="border-b border-drift-line pb-2 font-display text-[22px] font-bold tracking-head text-drift-text">
          Por que está aqui
        </h2>
        <ul>
          {lines.map((l) => (
            <li key={l.key} className="flex gap-3 border-b border-drift-line py-3 last:border-b-0">
              <span aria-hidden="true" className="mt-0.5 shrink-0 text-drift-text">
                <Icon name={l.icon} size={20} />
              </span>
              <div>
                <div className="text-[15px] font-semibold text-drift-text">{l.title}</div>
                <p className="text-[14px] leading-snug text-drift-body">{l.body}</p>
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex flex-col gap-2">
          <button type="button" className={BTN} onClick={onOpenLens}>
            Ajustar lente
          </button>
          {viaName && (
            <button type="button" className={BTN} onClick={onNoBring}>
              Não trazer mais por {viaName}
            </button>
          )}
        </div>
      </div>
    </SlideUpOverlay>
  )
}
