/**
 * Caminho de um post (v3.1 telas 06a/06b, 05b e o cartão "Seu post pegou"
 * da Atividade). Derivação PURA a partir dos dados locais:
 *   - o post (kind 9078): autor, hora e local declarado;
 *   - os spreads (kind 9079) que referenciam o post;
 *   - os comentários (kind 1111) do post — quem só conversou.
 *
 * Sink (kind 9080) não entra aqui de jeito nenhum: não há campo para ele.
 *
 * Quem passou para quem: o evento de Drift só diz QUAL post foi espalhado,
 * nunca "vi através de quem" (registrar isso vazaria o grafo de atenção,
 * §28). A árvore é ESTIMADA: primeiro por quem segue quem (dado público,
 * kind 3, já no banco local), depois por lugar e ordem de chegada (ver
 * "Pai estimado" abaixo). A UI diz que é estimativa.
 *
 * Lugares exibidos passam por k-anonimato (`assignDisplayPlaces`, K ≥ 3).
 */

import type { GeoPoint } from '../types/drift'
import { reachFromPath } from './post-reach'
import { assignDisplayPlaces, type Place } from './map-places'
import { cascadeScale, nearestPredecessor } from './cascade-parent'
import { appElapsed } from '../config/time-scale'

export interface PathPostInput {
  id: string
  authorPub: string
  createdAt: number
  location: Pick<GeoPoint, 'lat' | 'lng'> | null
}

export interface PathSpreadInput {
  pub: string
  createdAt: number
  location: Pick<GeoPoint, 'lat' | 'lng'> | null
  /** Conta nova (ainda não conta): só desenho, linha clara; fora do K. */
  faint?: boolean
}

export interface PathCommentInput {
  pub: string
  createdAt: number
}

/** Laço "quem segue quem": [quem segue, quem é seguido] (tabela `follows`). */
export type FollowLink = readonly [follower: string, following: string]

export interface PathInput {
  post: PathPostInput
  spreads: readonly PathSpreadInput[]
  comments?: readonly PathCommentInput[]
  /**
   * Laços entre as pessoas do post (opcional). Quando existem, valem antes
   * da estimativa por lugar/hora — ver "Pai estimado" em `derivePostPath`.
   */
  follows?: ReadonlyArray<FollowLink>
}

export type PathRole = 'origin' | 'spread' | 'talk'

export interface PathPerson {
  pub: string
  role: PathRole
  /** unix s */
  at: number
  /** Lugar exibido (já com k-anonimato) ou null sem local. */
  place: Place | null
  /** Índice do "pai" estimado em `people` (null só para a origem). */
  parent: number | null
  /** Quantas pessoas espalharam a partir desta (estimado, subárvore). */
  descendants: number
  /** 0 = origem, 1 = direto da origem, 2+ = via outra pessoa. */
  generation: number
  /** Drift de conta nova (só no desenho: ponto e linha claros). */
  faint?: boolean
  /** Conta nova que deu Drift e também comentou. */
  talked?: boolean
}

export interface PathPlace {
  place: Place
  /** Pessoas (origem + quem espalhou) com local neste lugar. */
  people: number
  firstAt: number
  isOrigin: boolean
  /** Lugar de onde veio a primeira pessoa daqui (estimado). */
  via: Place | null
}

export interface PathEdge {
  from: Place
  to: Place
  /** Hora da chegada (unix s). */
  at: number
  /** Todos os Drifts deste trecho são de conta nova (linha clara no Mapa). */
  faint?: boolean
}

export interface PostPath {
  postId: string
  /** Pessoas distintas que espalharam (sem o autor). */
  spreaderCount: number
  /** Lugares distintos exibidos (origem + quem espalhou, com local). */
  placeCount: number
  startAt: number
  endAt: number
  /** endAt − startAt, em segundos. */
  durationSec: number
  /** origem primeiro, depois quem espalhou (ASC), depois quem só conversou. */
  people: PathPerson[]
  places: PathPlace[]
  edges: PathEdge[]
}

export function derivePostPath(input: PathInput): PostPath {
  const { post } = input
  // Quem espalhou: um por pessoa (o mais antigo), sem o próprio autor.
  const firstSpread = new Map<string, PathSpreadInput>()
  for (const raw of input.spreads) {
    if (raw.pub === post.authorPub) continue
    // Revisão B4: relógio errado ou evento forjado com hora ANTES do post
    // não gera tempo negativo — conta como chegada no instante do post.
    const s = raw.createdAt < post.createdAt ? { ...raw, createdAt: post.createdAt } : raw
    const prev = firstSpread.get(s.pub)
    if (!prev || s.createdAt < prev.createdAt) firstSpread.set(s.pub, s)
  }
  const spreads = [...firstSpread.values()].sort(
    (a, b) => a.createdAt - b.createdAt || (a.pub < b.pub ? -1 : 1),
  )

  // Quem só conversou: comentou e não espalhou (nem é o autor).
  const talkFirst = new Map<string, number>()
  for (const c of input.comments ?? []) {
    if (c.pub === post.authorPub || firstSpread.has(c.pub)) continue
    const prev = talkFirst.get(c.pub)
    if (prev === undefined || c.createdAt < prev) talkFirst.set(c.pub, c.createdAt)
  }
  const talkers = [...talkFirst.entries()]
    .map(([pub, at]) => ({ pub, at }))
    .sort((a, b) => a.at - b.at || (a.pub < b.pub ? -1 : 1))

  const commenters = new Set((input.comments ?? []).map((c) => c.pub))

  // k-anonimato sobre origem + quem espalhou (quem conversou não tem local).
  const located = [
    { pub: post.authorPub, loc: post.location, faint: false },
    ...spreads.map((s) => ({ pub: s.pub, loc: s.location, faint: !!s.faint })),
  ]
  const display = assignDisplayPlaces(located, (x) => x.loc, (x) => x.pub, undefined, (x) => !x.faint)

  const people: PathPerson[] = [
    { pub: post.authorPub, role: 'origin', at: post.createdAt, place: display[0] ?? null, parent: null, descendants: 0, generation: 0 },
    ...spreads.map((s, i): PathPerson => ({
      pub: s.pub, role: 'spread', at: s.createdAt, place: display[i + 1] ?? null, parent: null, descendants: 0, generation: 1,
      ...(s.faint ? { faint: true, ...(commenters.has(s.pub) ? { talked: true } : {}) } : {}),
    })),
    ...talkers.map((t): PathPerson => ({
      pub: t.pub, role: 'talk', at: t.at, place: null, parent: null, descendants: 0, generation: 1,
    })),
  ]
  const locs: Array<Pick<GeoPoint, 'lat' | 'lng'> | null> = [
    post.location,
    ...spreads.map((s) => s.location),
    ...talkers.map(() => null),
  ]

  // Pai estimado (o evento não diz de quem cada um viu).
  // 1º laço de seguir (quem espalhou):
  //  - quem espalhou ANTES dela e que ela segue (o mais recente);
  //  - senão a origem, se ela segue o autor.
  //  Nunca alguém que espalhou depois.
  // 2º sem laço, tempo e lugar (cascade-parent): a predecessora de menor
  //  custo 0,5·Δtempo + 0,5·distância entre a origem e TODAS que
  //  espalharam antes — a corrente origem → A → B → C, não uma estrela.
  //  Quem só conversou, ou espalhou sem local → direto da origem (o único
  //  vínculo que o evento afirma).
  const spreadEnd = spreads.length // índices 1..spreadEnd são spreads
  const followsOf = new Map<string, Set<string>>()
  for (const [follower, following] of input.follows ?? []) {
    if (follower === following) continue
    let set = followsOf.get(follower)
    if (!set) { set = new Set(); followsOf.set(follower, set) }
    set.add(following)
  }
  const nodes = people.map((p, i) => ({ at: p.at, loc: i <= spreadEnd ? locs[i] ?? null : null }))
  // Conta nova (`faint`, só no desenho do Mapa) nunca é pai de quem conta:
  // a árvore de quem conta é a mesma do Caminho, com ou sem contas novas
  // (revisão do PR #17). A escala também sai só de quem conta.
  const isFaint = (j: number) => j >= 1 && j <= spreadEnd && !!spreads[j - 1]!.faint
  const scale = cascadeScale(nodes.slice(0, spreadEnd + 1).filter((_, j) => !isFaint(j)))
  for (let i = 1; i < people.length; i++) {
    const child = people[i]!
    let best = 0
    if (child.role === 'spread') {
      const eligible = isFaint(i) ? () => true : (j: number) => !isFaint(j)
      best = nearestPredecessor(nodes, i, scale, eligible)
      const byFollow = parentByFollow(people, i, followsOf.get(child.pub), post.authorPub, eligible)
      if (byFollow !== null) best = byFollow
    }
    child.parent = best
    child.generation = people[best]!.generation + 1
  }
  // Descendentes (só quem espalhou e conta: conta nova não soma em
  // "N pessoas a partir de X" nem no tamanho do ponto).
  for (let i = spreadEnd; i >= 1; i--) {
    const p = people[i]!
    if (p.parent !== null) people[p.parent]!.descendants += (p.faint ? 0 : 1) + p.descendants
  }

  // Lugares (origem + quem espalhou com local).
  const placeMap = new Map<string, PathPlace & { pubs: Set<string> }>()
  const edgeMap = new Map<string, PathEdge>()
  // Lugar aonde alguém que conta chegou: a linha até ali nunca sai clara.
  const countedPlaces = new Set<string>()
  for (let i = 1; i <= spreadEnd; i++) {
    const pl = people[i]!.place
    if (pl && !spreads[i - 1]?.faint) countedPlaces.add(pl.key)
  }
  for (let i = 0; i <= spreadEnd; i++) {
    const p = people[i]!
    if (!p.place) continue
    let pp = placeMap.get(p.place.key)
    if (!pp) {
      const parentPlace = p.parent !== null ? people[p.parent]!.place : null
      pp = {
        place: p.place,
        people: 0,
        firstAt: p.at,
        isOrigin: i === 0,
        via: parentPlace && parentPlace.key !== p.place.key ? parentPlace : null,
        pubs: new Set(),
      }
      placeMap.set(p.place.key, pp)
    }
    pp.pubs.add(p.pub)
    pp.people = pp.pubs.size
    if (p.parent !== null) {
      const from = people[p.parent]!.place
      if (from && from.key !== p.place.key) {
        const k = `${from.key}>${p.place.key}`
        const prev = edgeMap.get(k)
        const faint = !!spreads[i - 1]?.faint && !countedPlaces.has(p.place.key)
        if (!prev) edgeMap.set(k, faint ? { from, to: p.place, at: p.at, faint } : { from, to: p.place, at: p.at })
        else {
          if (p.at < prev.at) prev.at = p.at
          if (prev.faint && !faint) delete prev.faint
        }
      }
    }
  }
  const places = [...placeMap.values()]
    .map(({ pubs: _pubs, ...rest }) => rest)
    .sort((a, b) => (a.isOrigin ? -1 : b.isOrigin ? 1 : a.firstAt - b.firstAt))

  const endAt = spreads.length ? spreads[spreads.length - 1]!.createdAt : post.createdAt
  return {
    postId: post.id,
    spreaderCount: spreads.length,
    placeCount: places.length,
    startAt: post.createdAt,
    endAt: Math.max(endAt, post.createdAt),
    durationSec: Math.max(0, endAt - post.createdAt),
    people,
    places,
    edges: [...edgeMap.values()].sort((a, b) => a.at - b.at),
  }
}

/**
 * Pai pelo laço de seguir: a pessoa mais recente que espalhou ANTES de
 * `people[i]` e que ela segue; senão a origem (0) se ela segue o autor;
 * senão null (vale a regra de lugar e hora). `people[1..i-1]` estão em
 * ordem de chegada.
 */
function parentByFollow(
  people: readonly PathPerson[],
  i: number,
  follows: ReadonlySet<string> | undefined,
  authorPub: string,
  eligible: (j: number) => boolean = () => true,
): number | null {
  if (!follows || follows.size === 0) return null
  const at = people[i]!.at
  for (let j = i - 1; j >= 1; j--) {
    const q = people[j]!
    if (q.role === 'spread' && q.at < at && follows.has(q.pub) && eligible(j)) return j
  }
  return follows.has(authorPub) ? 0 : null
}

// ─── Alcance ──────────────────────────────────────────────────────────

/**
 * A regra ÚNICA do alcance (card, Caminho, Atividade, Mapa, Perfil):
 * pessoas = quem espalhou (sem o autor); cidades = lugares distintos
 * exibidos (k-anonimato K = 3) entre a origem e quem espalhou — e só
 * quando alguém espalhou (a origem sozinha não é alcance).
 */
// A regra mora em post-reach (ver lá o porquê); re-exportada aqui para
// as telas que já importam de post-path.
export { reachFromPath }

// ─── Escala de tempo ──────────────────────────────────────────────────

/**
 * Exercício em produção (B6, 2026-12-11): a escala de tempo dos Anéis
 * ("Tempo desde a publicação") e o rótulo de duração não podem encolher para
 * "1 minuto" quando ninguém espalhou. Um post de 29 h sem ninguém mostrava
 * "0 min — 1 min". A escala vai:
 *   - da publicação ao ÚLTIMO acontecimento do caminho — quem espalhou e
 *     também quem só conversou (senão o ponto vazado de quem comentou depois
 *     do último Drift cai fora da escala e não é desenhado; B7a);
 *   - e, enquanto ninguém espalhou, até AGORA: o tempo que o post já tem.
 * Com gente espalhando, o fim continua sendo o último acontecimento (é o
 * desenho: "N pessoas espalharam em 9 horas"; um post de 3 semanas que
 * espalhou nas 2 primeiras horas não vira um ponto só no centro).
 */
export function pathSpanSec(
  path: Pick<PostPath, 'startAt' | 'durationSec' | 'spreaderCount' | 'people'>,
  nowSec: number = Math.floor(Date.now() / 1000),
): number {
  let last = path.startAt + Math.max(0, path.durationSec)
  for (const p of path.people) if (p.at > last) last = p.at
  if (path.spreaderCount === 0 && nowSec > last) last = nowSec
  return Math.max(0, last - path.startAt)
}

// ─── Textos ───────────────────────────────────────────────────────────

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many
}

/** "9 horas", "40 minutos", "2 dias". */
export function formatDuration(sec: number): string {
  // Duração exibida em tempo do APP (= real com escala 1; config/time-scale.ts).
  sec = appElapsed(sec)
  const min = Math.round(sec / 60)
  if (min < 60) {
    const m = Math.max(1, min)
    return `${m} ${plural(m, 'minuto', 'minutos')}`
  }
  const h = Math.round(sec / 3600)
  if (h < 48) return `${h} ${plural(h, 'hora', 'horas')}`
  const d = Math.round(sec / 86400)
  return `${d} ${plural(d, 'dia', 'dias')}`
}

/** "14 pessoas espalharam, em 7 cidades, em 9 horas." */
export function pathHeadline(p: Pick<PostPath, 'spreaderCount' | 'placeCount' | 'durationSec'>): string {
  const { people, cities } = reachFromPath(p)
  if (people === 0) return 'Ninguém espalhou ainda.'
  const who = `${people} ${plural(people, 'pessoa espalhou', 'pessoas espalharam')}`
  const where = cities > 0 ? `, em ${cities} ${plural(cities, 'cidade', 'cidades')}` : ''
  return `${who}${where}, em ${formatDuration(p.durationSec)}.`
}

/**
 * Rótulo acessível dos Anéis. Sem ninguém espalhando, não diz "0 pessoas
 * espalharam em 1 minuto": diz há quanto tempo o post saiu.
 */
export function ringsAriaLabel(
  path: Pick<PostPath, 'startAt' | 'durationSec' | 'spreaderCount' | 'people'>,
  nowSec: number = Math.floor(Date.now() / 1000),
): string {
  const n = path.spreaderCount
  if (n === 0) return `Anéis do caminho: ninguém espalhou ainda; publicado há ${formatDuration(pathSpanSec(path, nowSec))}.`
  return `Anéis do caminho: ${n} ${plural(n, 'pessoa espalhou', 'pessoas espalharam')} em ${formatDuration(path.durationSec)}.`
}

/** "2 pessoas a partir de Carla" / "ninguém espalhou a partir de Diego ainda". */
export function fromPersonText(descendants: number, firstName: string): string {
  if (descendants <= 0) return `ninguém espalhou a partir de ${firstName} ainda`
  return `${descendants} ${plural(descendants, 'pessoa', 'pessoas')} a partir de ${firstName}`
}

/** Primeiro nome para frases curtas ("Iara Souza" → "Iara"). */
export function firstName(name: string): string {
  const t = name.trim()
  if (t.startsWith('npub1')) return t
  return t.split(/\s+/)[0] || t
}

export interface PathTimelineRow {
  key: string
  at: number
  /** Nome da pessoa, ou "3 pessoas". */
  who: string
  place: Place | null
  detail: string
  kind: 'origin' | 'spread' | 'group' | 'talk' | 'faint'
  generation: number
}

/**
 * Linhas da linha do tempo (06a). Quem veio direto da origem aparece pelo
 * nome; mais adiante, as pessoas de um mesmo lugar que vieram da mesma
 * pessoa viram um grupo ("3 pessoas · Brasília — via Iara"). Quem só
 * conversou aparece por último no seu horário, com ponto vazado.
 */
export function pathTimelineRows(path: PostPath, nameOf: (pub: string) => string): PathTimelineRow[] {
  const rows: PathTimelineRow[] = []
  const groups = new Map<string, PathTimelineRow & { n: number; firstWho: string }>()
  path.people.forEach((p, i) => {
    if (p.role === 'origin') {
      rows.push({ key: `o:${p.pub}`, at: p.at, who: nameOf(p.pub), place: p.place, detail: 'publicou', kind: 'origin', generation: 0 })
      return
    }
    const parent = p.parent !== null ? path.people[p.parent]! : null
    if (p.role === 'talk') {
      rows.push({ key: `t:${p.pub}`, at: p.at, who: nameOf(p.pub), place: null, detail: 'conversou, sem espalhar', kind: 'talk', generation: p.generation })
      return
    }
    // Conta nova (de-para 2026-12-11): linha própria, nunca em grupo com
    // quem conta, e sem "espalhou" — o Drift ainda não entra na conta.
    if (p.faint) {
      rows.push({
        key: `f:${p.pub}`, at: p.at, who: nameOf(p.pub), place: p.place,
        detail: p.talked ? 'deu Drift e conversou · conta nova' : 'deu Drift · conta nova',
        kind: 'faint', generation: p.generation,
      })
      return
    }
    if (p.generation <= 1 || !parent) {
      const fn = firstName(nameOf(p.pub))
      rows.push({
        key: `s:${p.pub}`, at: p.at, who: nameOf(p.pub), place: p.place,
        detail: p.descendants > 0 ? `espalhou · ${fromPersonText(p.descendants, fn)}` : 'espalhou',
        kind: 'spread', generation: p.generation,
      })
      return
    }
    const gk = `${p.parent}|${p.place?.key ?? '-'}`
    const via = firstName(nameOf(parent.pub))
    const g = groups.get(gk)
    if (g) {
      g.n += 1
      g.who = `${g.n} pessoas`
      g.detail = `via ${via}`
    } else {
      const row = {
        key: `g:${gk}:${i}`, at: p.at, who: nameOf(p.pub), place: p.place,
        detail: `espalhou · via ${via}`, kind: 'group' as const, generation: p.generation,
        n: 1, firstWho: nameOf(p.pub),
      }
      groups.set(gk, row)
      rows.push(row)
    }
  })
  return rows
    .map((r) => {
      if ('n' in r) {
        const { n: _n, firstWho: _f, ...rest } = r as PathTimelineRow & { n: number; firstWho: string }
        return rest
      }
      return r
    })
    .sort((a, b) => (a.kind === 'origin' ? -1 : b.kind === 'origin' ? 1 : a.at - b.at))
}
