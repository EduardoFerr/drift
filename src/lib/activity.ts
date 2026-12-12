/**
 * Atividade (v3.1 tela 08a/08b) — o que aconteceu com o que VOCÊ publicou.
 *
 * Derivação PURA sobre eventos locais já materializados:
 *   - 9078 post seu (base para saber o que é "seu post");
 *   - 9079 Drift de outra pessoa num post seu → "Iara levou seu post para Salvador";
 *   - 1111 comentário de outra pessoa num post seu → "Carla respondeu: …";
 *   - 3 (NIP-02) alguém passou a seguir você → "Elisa começou a seguir você".
 *
 * Sink (kind 9080) NUNCA gera item nem número: o `switch` abaixo não tem
 * caso para ele, e o carregador da tela nem lê a tabela de sinks.
 *
 * Lugar do Drift: o mesmo do Caminho do post (k-anonimato K ≥ 3 sobre as
 * pessoas com local daquele post).
 */

import type { GeoPoint } from '../types/drift'
import type { Place } from './map-places'
import { derivePostPath, fromPersonText, type FollowLink, type PostPath } from './post-path'
import { appElapsed } from '../config/time-scale'

export const KIND_POST = 9078
export const KIND_DRIFT = 9079
export const KIND_COMMENT = 1111
export const KIND_FOLLOW = 3

/** Evento local normalizado para a Atividade. */
export interface ActivityEvent {
  kind: number
  id: string
  pubkey: string
  created_at: number
  /** Post referenciado (Drift, comentário) ou o próprio id (post). */
  postId?: string
  location?: Pick<GeoPoint, 'lat' | 'lng'> | null
  /** Texto do comentário. */
  content?: string
  /** Kind 3: quem passou a ser seguido. */
  followed?: string
}

export type ActivityItem =
  | { type: 'spread'; id: string; at: number; actor: string; postId: string; place: Place | null; descendants: number }
  | { type: 'reply'; id: string; at: number; actor: string; postId: string; text: string }
  | { type: 'follow'; id: string; at: number; actor: string }

export interface ActivityHero {
  postId: string
  path: PostPath
}

export interface ActivityFeed {
  hero: ActivityHero | null
  items: ActivityItem[]
}

/** Mínimo de pessoas para o cartão "Seu post pegou." */
export const HERO_MIN_SPREADERS = 3
const MAX_ITEMS = 60

export function deriveActivity(
  me: string | null,
  events: readonly ActivityEvent[],
  opts: {
    hidden?: ReadonlySet<string>
    /** Laços "quem segue quem" (loadFollowLinks): base do "a partir de". */
    follows?: ReadonlyArray<FollowLink>
  } = {},
): ActivityFeed {
  if (!me) return { hero: null, items: [] }
  const hidden = opts.hidden ?? new Set<string>()

  const myPosts = new Map<string, ActivityEvent>()
  const spreadsByPost = new Map<string, ActivityEvent[]>()
  const commentsByPost = new Map<string, ActivityEvent[]>()
  const follows: ActivityEvent[] = []

  for (const e of events) {
    switch (e.kind) {
      case KIND_POST:
        if (e.pubkey === me) myPosts.set(e.postId ?? e.id, e)
        break
      case KIND_DRIFT:
        if (e.postId) push(spreadsByPost, e.postId, e)
        break
      case KIND_COMMENT:
        if (e.postId) push(commentsByPost, e.postId, e)
        break
      case KIND_FOLLOW:
        if (e.followed === me && e.pubkey !== me) follows.push(e)
        break
      default:
        // Qualquer outro kind (incluindo Sink 9080) é ignorado.
        break
    }
  }

  const items: ActivityItem[] = []
  let hero: ActivityHero | null = null

  for (const [postId, post] of myPosts) {
    const spreads = spreadsByPost.get(postId) ?? []
    const comments = commentsByPost.get(postId) ?? []
    const path = derivePostPath({
      post: { id: postId, authorPub: me, createdAt: post.created_at, location: post.location ?? null },
      spreads: spreads.map((s) => ({ pub: s.pubkey, createdAt: s.created_at, location: s.location ?? null })),
      comments: comments.map((c) => ({ pub: c.pubkey, createdAt: c.created_at })),
      follows: opts.follows,
    })
    const byPub = new Map(path.people.filter((p) => p.role === 'spread').map((p) => [p.pub, p]))
    for (const s of spreads) {
      if (s.pubkey === me || hidden.has(s.pubkey)) continue
      const person = byPub.get(s.pubkey)
      if (!person || person.at !== s.created_at) continue
      items.push({ type: 'spread', id: s.id, at: s.created_at, actor: s.pubkey, postId, place: person.place, descendants: person.descendants })
    }
    for (const c of comments) {
      if (c.pubkey === me || hidden.has(c.pubkey)) continue
      items.push({ type: 'reply', id: c.id, at: c.created_at, actor: c.pubkey, postId, text: (c.content ?? '').trim() })
    }
    if (path.spreaderCount >= HERO_MIN_SPREADERS) {
      if (
        !hero ||
        path.spreaderCount > hero.path.spreaderCount ||
        (path.spreaderCount === hero.path.spreaderCount && path.startAt > hero.path.startAt)
      ) {
        hero = { postId, path }
      }
    }
  }
  const seenFollower = new Set<string>()
  for (const f of [...follows].sort((a, b) => b.created_at - a.created_at)) {
    if (hidden.has(f.pubkey) || seenFollower.has(f.pubkey)) continue
    seenFollower.add(f.pubkey)
    items.push({ type: 'follow', id: f.id, at: f.created_at, actor: f.pubkey })
  }

  items.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))
  return { hero, items: items.slice(0, MAX_ITEMS) }
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const arr = m.get(k)
  if (arr) arr.push(v)
  else m.set(k, [v])
}

/**
 * Frase principal do item, sem marcação ("Iara Souza levou seu post para
 * Salvador"). Nome de exibição INTEIRO, como no card (exercício B8: "Teste"
 * sozinho não dizia se era "Teste QA" ou "Teste QA 2"). A tela corta o
 * nome comprido visualmente (truncate), não o texto.
 */
export function activityText(item: ActivityItem, nameOf: (pub: string) => string): string {
  const who = nameOf(item.actor).trim()
  switch (item.type) {
    case 'spread':
      return item.place ? `${who} levou seu post para ${item.place.label}` : `${who} espalhou seu post`
    case 'reply':
      return `${who} respondeu: “${shorten(item.text, 120)}”`
    case 'follow':
      return `${who} começou a seguir você`
  }
}

/**
 * Linha de apoio do item. Resposta diz em qual post ("no seu post “Feira
 * de sábado…”"); sem o texto do post (só imagem, ou fora do banco), "na
 * conversa".
 */
export function activityDetail(
  item: ActivityItem,
  nameOf: (pub: string) => string,
  postTextOf?: (postId: string) => string | null | undefined,
): string {
  switch (item.type) {
    case 'spread':
      return fromPersonText(item.descendants, nameOf(item.actor).trim())
    case 'reply': {
      const t = postTextOf?.(item.postId)?.replace(/\s+/g, ' ').trim()
      return t ? `no seu post “${shorten(t, POST_EXCERPT_MAX)}”` : 'na conversa'
    }
    case 'follow':
      return ''
  }
}

/** Tamanho máximo do trecho do post na linha de apoio. */
export const POST_EXCERPT_MAX = 40

/**
 * Texto do post (1º subpost com texto) a partir do `content` JSON da
 * tabela `posts`. Sem texto ou JSON inválido: null.
 */
export function postTextFromContent(content: string | null | undefined): string | null {
  if (!content) return null
  try {
    const parsed = JSON.parse(content) as { subposts?: Array<{ text?: unknown }> }
    if (!Array.isArray(parsed.subposts)) return null
    for (const sp of parsed.subposts) {
      if (typeof sp?.text === 'string' && sp.text.trim()) return sp.text.trim()
    }
    return null
  } catch {
    return null
  }
}

/** Uma linha só, cortada em `max` caracteres com "…". */
export function shorten(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/** "agora", "12 min", "3 h", "2 d", "08/12". */
export function shortAgo(at: number, now: number): string {
  // Idade exibida em tempo do APP (= real com escala 1; config/time-scale.ts).
  const d = Math.max(0, appElapsed(now - at))
  if (d < 60) return 'agora'
  if (d < 3600) return `${Math.floor(d / 60)} min`
  if (d < 86400) return `${Math.floor(d / 3600)} h`
  if (d < 7 * 86400) return `${Math.floor(d / 86400)} d`
  const dt = new Date(at * 1000)
  return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`
}
