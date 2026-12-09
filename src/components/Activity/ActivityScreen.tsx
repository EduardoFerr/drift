/**
 * Atividade (v3.1 08a; vazia 08b) — o que aconteceu com o que você publicou:
 * "Seu post pegou", quem levou seu post para onde, respostas, novos
 * seguidores. Sink nunca gera item nem número.
 *
 * Abrir como layer:
 *   pushLayer({ id: 'activity', component: ActivityScreen, props: { onCompose, onOpenPost } })
 * Todas as props são opcionais; sem `onCompose` o botão da tela vazia some.
 */

import { useEffect, useState } from 'react'
import { DriftSymbol } from '../Brand/Brand'
import { useBootStore } from '../../lib/bootstrap'
import { pushLayer } from '../../lib/layer-stack'
import { useModLocalStore } from '../../lib/moderation-local'
import { activityDetail, activityText, deriveActivity, shortAgo, type ActivityFeed, type ActivityItem } from '../../lib/activity'
import { firstName, formatDuration, plural, reachFromPath, type PostPath } from '../../lib/post-path'
import { fallbackName, loadActivityEvents, loadFollowLinks, loadNames } from '../Map/loaders'
import { FOCUS_RING, ScreenShell } from '../Map/ScreenShell'
import { PostPathScreen } from '../Path/PostPathScreen'

export interface ActivityScreenProps {
  onClose?: () => void
  variant?: 'layer' | 'page' | 'section'
  /** "Escrever um drift" da tela vazia. */
  onCompose?: () => void
  /** Abre a conversa de um post seu (item de resposta). */
  onOpenPost?: (postId: string) => void
  /** Abre o perfil de quem passou a seguir você. */
  onOpenProfile?: (pub: string) => void
}

type State = { status: 'loading' } | { status: 'ready'; feed: ActivityFeed; names: Map<string, string>; now: number }

function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean)
  const s = parts.length >= 2 ? `${parts[0]![0]}${parts[1]![0]}` : (parts[0] ?? '?').slice(0, 2)
  return s.toUpperCase()
}

export function ActivityScreen({ onClose, variant = 'layer', onCompose, onOpenPost, onOpenProfile }: ActivityScreenProps) {
  const me = useBootStore((s) => s.identity?.npub ?? null)
  const blocked = useModLocalStore((s) => s.blocked)
  const muted = useModLocalStore((s) => s.muted)
  const [state, setState] = useState<State>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    const now = Math.floor(Date.now() / 1000)
    if (!me) { setState({ status: 'ready', feed: { hero: null, items: [] }, names: new Map(), now }); return }
    setState({ status: 'loading' })
    void (async () => {
      const events = await loadActivityEvents(me).catch(() => [])
      const spreaders = events.filter((e) => e.kind === 9079).map((e) => e.pubkey)
      const follows = await loadFollowLinks([me, ...spreaders]).catch(() => [])
      const feed = deriveActivity(me, events, { hidden: new Set([...blocked, ...muted]), follows })
      const names = await loadNames(feed.items.map((i) => i.actor)).catch(() => new Map<string, string>())
      if (!cancelled) setState({ status: 'ready', feed, names, now })
    })()
    return () => { cancelled = true }
  }, [me, blocked, muted])

  const nameOf = (pub: string) => (state.status === 'ready' ? state.names.get(pub) : undefined) ?? fallbackName(pub)
  const openPath = (postId: string) => pushLayer({ id: 'post-path', component: PostPathScreen, props: { postId } })

  return (
    <ScreenShell title="Atividade" onClose={onClose} variant={variant}>
      {state.status === 'loading' ? (
        <div aria-busy="true" aria-label="carregando a atividade" className="mx-4 mt-2.5 h-28 animate-pulse rounded-2xl bg-drift-surf2 motion-reduce:animate-none" />
      ) : state.feed.items.length === 0 && !state.feed.hero ? (
        <ActivityEmpty onCompose={onCompose} />
      ) : (
        <>
          {state.feed.hero && (
            <div className="mx-4 mt-2.5 flex items-center gap-3.5 rounded-2xl bg-drift-text p-4 text-drift-bg" data-testid="activity-hero">
              <DriftSymbol size={56} />
              <div className="min-w-0 flex-1">
                <p className="tracking-head font-display text-[19px] font-semibold leading-tight">Seu post pegou.</p>
                <HeroLine path={state.feed.hero.path} />
                <button
                  type="button"
                  onClick={() => openPath(state.feed.hero!.postId)}
                  className="mt-1 inline-flex min-h-11 items-center rounded text-[13px] font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-bg"
                >
                  Ver caminho ›
                </button>
              </div>
            </div>
          )}
          <ul className="mx-4 mt-3.5" data-testid="activity-list">
            {state.feed.items.map((item) => (
              <ActivityRow
                key={`${item.type}:${item.id}`}
                item={item}
                now={state.now}
                nameOf={nameOf}
                onOpen={
                  item.type === 'spread' ? () => openPath(item.postId)
                    : item.type === 'reply' && onOpenPost ? () => onOpenPost(item.postId)
                      : item.type === 'follow' && onOpenProfile ? () => onOpenProfile(item.actor)
                        : undefined
                }
              />
            ))}
          </ul>
        </>
      )}
    </ScreenShell>
  )
}

/** "14 pessoas espalharam, em 7 cidades, em 9 horas" — mesma regra do card (reachFromPath). */
function HeroLine({ path }: { path: PostPath }) {
  const { people, cities } = reachFromPath(path)
  return (
    <p className="mt-1 text-[13px] opacity-75">
      <b className="font-mono font-semibold opacity-100">{people}</b>{' '}
      {plural(people, 'pessoa espalhou', 'pessoas espalharam')}
      {cities > 0 && `, em ${cities} ${plural(cities, 'cidade', 'cidades')}`}
      , em {formatDuration(path.durationSec)}
    </p>
  )
}

function ActivityRow({ item, now, nameOf, onOpen }: { item: ActivityItem; now: number; nameOf: (pub: string) => string; onOpen?: () => void }) {
  const name = nameOf(item.actor)
  const who = firstName(name)
  const detail = activityDetail(item, nameOf)
  const sentence =
    item.type === 'spread' ? (
      item.place ? <><b className="font-semibold text-drift-text">{who}</b> levou seu post para <b className="font-semibold text-drift-text">{item.place.label}</b></>
        : <><b className="font-semibold text-drift-text">{who}</b> espalhou seu post</>
    ) : item.type === 'reply' ? (
      <><b className="font-semibold text-drift-text">{who}</b> {activityText(item, nameOf).slice(who.length + 1)}</>
    ) : (
      <><b className="font-semibold text-drift-text">{who}</b> começou a seguir você</>
    )
  const body = (
    <>
      <span aria-hidden="true" className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-full bg-drift-surf2 text-[12px] font-semibold text-drift-text shadow-[inset_0_0_0_1px_var(--drift-line,var(--drift-border))]">
        {initials(name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] leading-[1.4] text-drift-body">{sentence}</span>
        {detail && <span className="mt-[3px] block text-[12px] text-drift-muted">{detail}</span>}
      </span>
      <span className="font-mono text-[12px] font-medium text-drift-muted">{shortAgo(item.at, now)}</span>
    </>
  )
  const cls = 'flex w-full items-start gap-3 border-b border-drift-line py-3 text-left'
  return (
    <li data-type={item.type}>
      {onOpen ? (
        <button type="button" onClick={onOpen} className={`${cls} min-h-11 ${FOCUS_RING}`}>{body}</button>
      ) : (
        <div className={cls}>{body}</div>
      )}
    </li>
  )
}

/** 08b — nada ainda. */
export function ActivityEmpty({ onCompose }: { onCompose?: () => void }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center" data-testid="activity-empty">
      <span className="text-drift-text"><DriftSymbol size={72} /></span>
      <p className="tracking-head mt-5 font-display text-[24px] font-semibold leading-tight text-drift-text">Ainda só com você.</p>
      <p className="mt-2.5 text-[15px] leading-normal text-drift-body">Quando alguém der drift ou responder um post seu, aparece aqui.</p>
      {onCompose && (
        <button
          type="button"
          onClick={onCompose}
          className={`mt-[18px] min-h-12 w-full rounded-xl bg-drift-surface text-[15px] font-semibold text-drift-text shadow-[inset_0_0_0_1.5px_var(--drift-line,var(--drift-border))] ${FOCUS_RING}`}
        >
          Escrever um drift
        </button>
      )}
    </div>
  )
}
