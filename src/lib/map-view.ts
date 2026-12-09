/**
 * Mapa v3.1 (tela 05) — agregação por lugar e projeção sobre grade, offline.
 *
 * Nada de tiles nem de biblioteca de mapa: cada lugar vira um ponto numa
 * grade de latitude/longitude desenhada em SVG. Puro (§7).
 */

import type { GeoPoint } from '../types/drift'
import { assignDisplayPlaces, type Place } from './map-places'
import type { PostPath } from './post-path'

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
}

export interface MapModel {
  points: MapPoint[]
  arcs: MapArc[]
  startAt: number
  endAt: number
}

export const DAY_SEC = 24 * 3600

/**
 * Global / Sua rede: posts das últimas 24 h com local, por lugar exibido.
 * O k-anonimato conta AUTORES distintos por cidade.
 */
export function deriveAreaMap(
  posts: readonly AreaPostInput[],
  now: number,
  windowSec: number = DAY_SEC,
): MapModel {
  const from = now - windowSec
  const inWindow = posts.filter((p) => p.location && p.createdAt >= from && p.createdAt <= now)
  const display = assignDisplayPlaces(inWindow, (p) => p.location, (p) => p.authorPub)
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
  return { points, arcs: [], startAt: from, endAt: now }
}

/** Este post: lugares do caminho (pessoas por lugar) + arcos estimados. */
export function postMapModel(path: PostPath): MapModel {
  return {
    points: path.places.map((p) => ({
      place: p.place,
      count: p.people,
      people: p.people,
      firstAt: p.firstAt,
      isOrigin: p.isOrigin,
      via: p.via,
    })),
    arcs: path.edges.map((e) => ({ from: e.from, to: e.to, at: e.at })),
    startAt: path.startAt,
    endAt: Math.max(path.endAt, path.startAt + 1),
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

/** "09:10" na hora local. */
export function hhmm(at: number): string {
  const d = new Date(at * 1000)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
