/**
 * Mapa v3.1 (tela 05) — agregação por lugar e projeção sobre grade, offline.
 *
 * O modelo não sabe de tiles nem de biblioteca de mapa: lugares (já com
 * k-anonimato) e arcos com horário. Quem desenha é o MapLibre + deck.gl
 * (SpreadMap, com mapa de fundo) ou o SVG local (CityMap, sem). Puro (§7).
 */

import { cascadeScale, nearestPredecessor } from './cascade-parent'
import type { GeoPoint } from '../types/drift'
import { assignDisplayPlaces, type Place } from './map-places'
import { pathSpanSec, type PostPath } from './post-path'
import { appElapsed, scaledSec, TIME_SCALE } from '../config/time-scale'

export type MapMode = 'global' | 'post' | 'network'

export interface AreaPostInput {
  id: string
  authorPub: string
  createdAt: number
  location: Pick<GeoPoint, 'lat' | 'lng'> | null
}

export interface MapPoint {
  place: Place
  /** Global/Sua rede: posts que saíram dali. Este post: pessoas. */
  count: number
  /** Pessoas distintas com local ali (base do k-anonimato). */
  people: number
  firstAt: number
  isOrigin?: boolean
  via?: Place | null
}

export interface MapArc {
  from: Place
  to: Place
  at: number
  /** Global/Sua rede: quantos Drifts fizeram esse caminho. */
  count?: number
  /** Só Drifts de conta nova (ainda não contam): linha clara, sem brilho. */
  faint?: boolean
}

/**
 * Um Drift com local dos dois lados: o post saiu de `from` (local do
 * autor no post) e foi espalhado em `to` (local de quem espalhou).
 * Base da malha (arcos) do Mapa Global e Sua rede.
 */
export interface AreaSpreadInput {
  postId: string
  authorPub: string
  from: Pick<GeoPoint, 'lat' | 'lng'> | null
  spreaderPub: string
  to: Pick<GeoPoint, 'lat' | 'lng'> | null
  createdAt: number
  /** false = conta nova: entra no desenho (linha clara), não no K. Padrão: true. */
  counts?: boolean
}

export interface MapModel {
  points: MapPoint[]
  arcs: MapArc[]
  startAt: number
  endAt: number
}

/** Janela do mapa: 24 h do app (escala em config/time-scale.ts; 1 em produção). */
export const DAY_SEC = scaledSec(24 * 3600)

/**
 * Global / Sua rede: posts das últimas 24 h com local, por lugar exibido.
 * O k-anonimato conta PESSOAS distintas por cidade — autores dos posts e,
 * quando há malha, também quem espalhou (os dois lados de cada arco).
 *
 * `spreads` (opcional) vira a malha: em cada post, cada Drift liga a quem
 * mais provavelmente passou o post para a pessoa (cascade-parent: a
 * origem ou outra pessoa que espalhou antes, por tempo e lugar), então a
 * malha mostra a corrente origem → A → B → C. Um arco por par de lugares
 * EXIBIDOS (já arredondados cidade→estado pelo mesmo k-anonimato dos
 * pontos), com o horário do primeiro Drift e quantos Drifts fizeram o
 * caminho. Drift dentro do mesmo lugar não vira arco.
 */
export function deriveAreaMap(
  posts: readonly AreaPostInput[],
  now: number,
  windowSec: number = DAY_SEC,
  spreads: readonly AreaSpreadInput[] = [],
): MapModel {
  const from = now - windowSec
  const inWindow = posts.filter((p) => p.location && p.createdAt >= from && p.createdAt <= now)
  const mesh = spreads.filter(
    (s) => s.from && s.to && s.spreaderPub !== s.authorPub && s.createdAt >= from && s.createdAt <= now,
  )
  // Um só conjunto de pessoas para o k-anonimato: pontos e arcos usam o
  // mesmo lugar exibido (nunca "Salvador" no arco e "Bahia" no ponto).
  type Item = { pub: string; loc: Pick<GeoPoint, 'lat' | 'lng'> | null; k: boolean }
  const items: Item[] = inWindow.map((p) => ({ pub: p.authorPub, loc: p.location, k: true }))
  for (const s of mesh) {
    items.push({ pub: s.authorPub, loc: s.from, k: true }, { pub: s.spreaderPub, loc: s.to, k: s.counts !== false })
  }
  // Conta nova não entra no K (contas falsas não destravam o nome da cidade).
  const allPlaces = assignDisplayPlaces(items, (it) => it.loc, (it) => it.pub, undefined, (it) => it.k)
  const display = allPlaces.slice(0, inWindow.length)
  const byKey = new Map<string, MapPoint & { pubs: Set<string> }>()
  inWindow.forEach((p, i) => {
    const place = display[i]
    if (!place) return
    let pt = byKey.get(place.key)
    if (!pt) {
      pt = { place, count: 0, people: 0, firstAt: p.createdAt, pubs: new Set() }
      byKey.set(place.key, pt)
    }
    pt.count += 1
    pt.pubs.add(p.authorPub)
    pt.people = pt.pubs.size
    pt.firstAt = Math.min(pt.firstAt, p.createdAt)
  })
  const points = [...byKey.values()]
    .map(({ pubs: _p, ...rest }) => rest)
    .sort((a, b) => b.count - a.count || (a.place.key < b.place.key ? -1 : 1))

  // Pai estimado de cada Drift, post a post. nodes[0] = a origem (local do
  // post, no horário do primeiro Drift: o post é anterior a todos eles).
  const byPost = new Map<string, number[]>()
  mesh.forEach((s, i) => {
    const list = byPost.get(s.postId)
    if (list) list.push(i)
    else byPost.set(s.postId, [i])
  })
  const parentOf = new Array<number>(mesh.length).fill(-1) // -1 = a origem
  for (const idx of byPost.values()) {
    idx.sort((x, y) => mesh[x]!.createdAt - mesh[y]!.createdAt || x - y)
    const first = mesh[idx[0]!]!
    const nodes = [
      { at: first.createdAt, loc: first.from },
      ...idx.map((k) => ({ at: mesh[k]!.createdAt, loc: mesh[k]!.to })),
    ]
    // Conta nova nunca é pai de quem conta (revisão do PR #17): a linha
    // cheia sai da origem ou de outra pessoa que conta. Escala só de quem conta.
    const isNew = (j: number) => j >= 1 && mesh[idx[j - 1]!]!.counts === false
    const scale = cascadeScale(nodes.filter((_, j) => !isNew(j)))
    idx.forEach((k, n) => {
      const eligible = isNew(n + 1) ? () => true : (j: number) => !isNew(j)
      const j = nearestPredecessor(nodes, n + 1, scale, eligible)
      parentOf[k] = j === 0 ? -1 : idx[j - 1]!
    })
  }

  // Lugar aonde alguém que conta chegou (por post): a linha até ali sai
  // normal mesmo se a conta nova chegou antes — não apaga quem conta.
  const countedTo = new Set<string>()
  mesh.forEach((s, i) => {
    const b = allPlaces[inWindow.length + i * 2 + 1]
    if (b && s.counts !== false) countedTo.add(`${s.postId}|${b.key}`)
  })
  const arcByKey = new Map<string, MapArc & { count: number }>()
  mesh.forEach((s, i) => {
    const parent = parentOf[i]!
    const a = parent < 0
      ? allPlaces[inWindow.length + i * 2]
      : allPlaces[inWindow.length + parent * 2 + 1]
    const b = allPlaces[inWindow.length + i * 2 + 1]
    if (!a || !b || a.key === b.key) return
    const key = `${a.key}>${b.key}`
    const arc = arcByKey.get(key)
    const faint = s.counts === false && !countedTo.has(`${s.postId}|${b.key}`)
    if (!arc) arcByKey.set(key, faint ? { from: a, to: b, at: s.createdAt, count: 1, faint } : { from: a, to: b, at: s.createdAt, count: 1 })
    else {
      arc.count += 1
      arc.at = Math.min(arc.at, s.createdAt)
      if (arc.faint && !faint) delete arc.faint
    }
  })
  const arcs = [...arcByKey.values()].sort(
    (x, y) => x.at - y.at || (`${x.from.key}>${x.to.key}` < `${y.from.key}>${y.to.key}` ? -1 : 1),
  )
  return { points, arcs, startAt: from, endAt: now }
}

/**
 * Este post: lugares do caminho (pessoas por lugar) + arcos estimados.
 * A linha do tempo vai da publicação ao fim de `pathSpanSec` (o mesmo dos
 * Anéis): sem ninguém espalhando, até agora — um post de 29 h sem ninguém
 * mostrava "1 hora" (exercício B6).
 */
export function postMapModel(
  path: PostPath,
  nowSec: number = Math.floor(Date.now() / 1000),
  /**
   * Caminho com os Drifts de conta nova (`faint`) para o desenho: os arcos
   * vêm dele; pontos, números e escala continuam de `path`.
   */
  drawPath?: PostPath,
): MapModel {
  return {
    points: path.places.map((p) => ({
      place: p.place,
      count: p.people,
      people: p.people,
      firstAt: p.firstAt,
      isOrigin: p.isOrigin,
      via: p.via,
    })),
    arcs: (drawPath ?? path).edges.map((e) => (e.faint ? { from: e.from, to: e.to, at: e.at, faint: true } : { from: e.from, to: e.to, at: e.at })),
    startAt: path.startAt,
    endAt: path.startAt + Math.max(1, pathSpanSec(path, nowSec)),
  }
}

// ─── Projeção ─────────────────────────────────────────────────────────

export interface Projection {
  x: (lng: number) => number
  y: (lat: number) => number
  /** Linhas da grade (em graus) já dentro da caixa. */
  gridLng: number[]
  gridLat: number[]
  width: number
  height: number
}

const STEPS = [1, 2, 5, 10, 15, 20, 30, 45]

/**
 * Tudo o que o mapa desenha: pontos e as duas pontas de cada arco. Um arco
 * claro (conta nova) pode ir até um lugar que não vira ponto; enquadrar só
 * os pontos deixava a linha sair da moldura no mapa reserva (exercício 2, N3).
 */
export function modelCoords(model: MapModel): Array<{ lat: number; lng: number }> {
  const out: Array<{ lat: number; lng: number }> = model.points.map((p) => p.place)
  for (const a of model.arcs) out.push(a.from, a.to)
  return out
}

/**
 * Projeção equiretangular ajustada aos pontos, com margem e a mesma escala
 * nos dois eixos (1° de longitude encolhe por cos(latitude média)). Sem
 * pontos: enquadra o Brasil.
 */
export function fitProjection(
  coords: ReadonlyArray<{ lat: number; lng: number }>,
  width: number,
  height: number,
  pad = 28,
): Projection {
  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity
  for (const c of coords) {
    minLat = Math.min(minLat, c.lat); maxLat = Math.max(maxLat, c.lat)
    minLng = Math.min(minLng, c.lng); maxLng = Math.max(maxLng, c.lng)
  }
  if (!Number.isFinite(minLat)) { minLat = -34; maxLat = 5; minLng = -74; maxLng = -34 }
  // Caixa mínima de 8° para não ampliar demais um ponto só.
  const midLat0 = (minLat + maxLat) / 2, midLng0 = (minLng + maxLng) / 2
  const span = 8
  if (maxLat - minLat < span) { minLat = midLat0 - span / 2; maxLat = midLat0 + span / 2 }
  if (maxLng - minLng < span) { minLng = midLng0 - span / 2; maxLng = midLng0 + span / 2 }

  const k = Math.max(0.2, Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180))
  const innerW = width - pad * 2, innerH = height - pad * 2
  const scale = Math.min(innerW / ((maxLng - minLng) * k), innerH / (maxLat - minLat))
  const cx = (minLng + maxLng) / 2, cy = (minLat + maxLat) / 2
  const x = (lng: number) => width / 2 + (lng - cx) * k * scale
  const y = (lat: number) => height / 2 - (lat - cy) * scale

  const lngMin = cx - width / 2 / (k * scale), lngMax = cx + width / 2 / (k * scale)
  const latMin = cy - height / 2 / scale, latMax = cy + height / 2 / scale
  const pick = (range: number) => STEPS.find((s) => range / s <= 9) ?? 90
  const gl = pick(lngMax - lngMin), ga = pick(latMax - latMin)
  const gridLng: number[] = []
  for (let v = Math.ceil(lngMin / gl) * gl; v <= lngMax; v += gl) gridLng.push(v)
  const gridLat: number[] = []
  for (let v = Math.ceil(latMin / ga) * ga; v <= latMax; v += ga) gridLat.push(v)
  return { x, y, gridLng, gridLat, width, height }
}

/** Fração [0,1] de `at` dentro de [start, end]. */
export function timeFraction(at: number, start: number, end: number): number {
  if (end <= start) return 1
  return Math.min(1, Math.max(0, (at - start) / (end - start)))
}

/**
 * Quando cada ponto aparece na barra de tempo (fração [0,1], por chave de
 * lugar). Um ponto que recebe uma linha espera a linha chegar: ele surge na
 * ponta da linha, nunca antes dela (pedido de 2026-12-11).
 *
 * `drawWindow(t)` diz em que trecho da barra a linha de horário `t` se
 * desenha: [começa, chega]. O ponto só espera pela linha quando não existia
 * claramente antes dela — post publicado ali bem antes de a linha sair
 * (mais que a duração do desenho) aparece na hora dele. A origem aparece
 * desde o início.
 */
export function pointAppearAt(
  model: MapModel,
  drawWindow: (t: number) => readonly [number, number],
): Map<string, number> {
  const frac = (at: number) => timeFraction(at, model.startAt, model.endAt)
  const incoming = new Map<string, Array<readonly [number, number]>>()
  for (const a of model.arcs) {
    if (a.from.key === a.to.key) continue
    const list = incoming.get(a.to.key) ?? []
    list.push(drawWindow(frac(a.at)))
    incoming.set(a.to.key, list)
  }
  const out = new Map<string, number>()
  for (const p of model.points) {
    if (p.isOrigin) { out.set(p.place.key, 0); continue }
    const base = frac(p.firstAt)
    let appear = base
    for (const [s, e] of (incoming.get(p.place.key) ?? []).slice().sort((x, y) => x[0] - y[0])) {
      const lead = Math.max(0, e - s)
      // Linha que sai depois de o ponto já estar lá há tempo: não atrasa.
      if (base < s - lead) continue
      appear = Math.max(base, e)
      break
    }
    out.set(p.place.key, Math.min(1, appear))
  }
  return out
}

/**
 * Instante real → instante do relógio do app. Só muda com a escala de tempo
 * (dev): a distância até `now` é esticada pela escala, então 21 h do app que
 * passaram em 10,5 min reais aparecem 21 h antes de agora, e não "no mesmo
 * minuto". Com escala 1 devolve `at` sem tocar (produção nunca muda).
 */
function appClockAt(at: number, now: number): number {
  return TIME_SCALE === 1 ? at : now - appElapsed(now - at)
}

function clockHM(at: number): string {
  const d = new Date(at * 1000)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** "09:10" na hora local (do relógio do app, se a escala de tempo estiver ligada). */
export function hhmm(at: number, now: number = Math.floor(Date.now() / 1000)): string {
  return clockHM(appClockAt(at, now))
}

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'] as const
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'] as const

/**
 * Dia e hora para os extremos da linha do tempo do Mapa, na hora local:
 * "hoje 14:30", "ontem 09:10", "ter 14:30" (até 6 dias) ou "10 dez, 14:30".
 * Um caminho de 35 h que mostra só "10:56 → 21:31" esconde que virou o dia.
 */
export function dayTime(at: number, now: number = Math.floor(Date.now() / 1000)): string {
  const { day, time } = dayParts(at, now)
  if (day === null) return `hoje ${time}`
  // Data ("10 dez") leva vírgula; "ontem"/"ter" não.
  return /\d/.test(day) ? `${day}, ${time}` : `${day} ${time}`
}

/**
 * Dia e hora separados: `day` é null quando é hoje; senão "ontem", "ter",
 * "10 dez" ou "10 dez 2025" (outro ano). Usado pela linha do tempo do
 * Caminho (exercício B7b): "21:24 publicou" de ontem não pode aparecer como
 * se fosse antes de "02:07" de hoje sem dizer o dia.
 */
export function dayParts(at: number, now: number = Math.floor(Date.now() / 1000)): { day: string | null; time: string } {
  const shifted = appClockAt(at, now)
  const d = new Date(shifted * 1000)
  const today = new Date(now * 1000)
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((startOf(today) - startOf(d)) / 86_400_000)
  const time = clockHM(shifted)
  if (days === 0) return { day: null, time }
  if (days === 1) return { day: 'ontem', time }
  if (days > 1 && days < 7) return { day: WEEKDAYS[d.getDay()]!, time }
  // Outro ano: o ano aparece, senão 10/dez/2025 e 10/dez/2026 ficam iguais.
  if (d.getFullYear() !== today.getFullYear()) return { day: `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`, time }
  return { day: `${d.getDate()} ${MONTHS[d.getMonth()]}`, time }
}
