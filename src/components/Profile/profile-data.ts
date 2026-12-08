/**
 * Consultas locais do Perfil v3.1 (07a, 07b, 16e). Tudo do SQLite deste
 * aparelho; nada sai. Nenhuma consulta conta sinks: nenhum número de sink
 * aparece no Perfil (regra de produto v3.1).
 *
 * `spreads.created_at` e `posts.created_at` estão em segundos unix.
 */
import { db } from '../../lib/db'
import { firstTextOf } from './profile-utils'

export interface OwnStats {
  posts: number
  /** Pessoas (distintas, fora você) que deram drift em posts seus. */
  spreaders: number
  /** Cidades distintas de onde vieram esses drifts (só de quem mostra o local). */
  cities: number
}

export async function loadOwnStats(pub: string): Promise<OwnStats> {
  const row = await db.get<{ posts: number; spreaders: number; cities: number }>(
    `SELECT
       (SELECT COUNT(*) FROM posts WHERE author_pub = ?) AS posts,
       (SELECT COUNT(DISTINCT s.spreader_pub) FROM spreads s JOIN posts p ON p.id = s.post_id
          WHERE p.author_pub = ? AND s.spreader_pub <> ?) AS spreaders,
       (SELECT COUNT(DISTINCT json_extract(s.location, '$.city')) FROM spreads s JOIN posts p ON p.id = s.post_id
          WHERE p.author_pub = ? AND s.location IS NOT NULL) AS cities`,
    [pub, pub, pub, pub],
  )
  return { posts: row?.posts ?? 0, spreaders: row?.spreaders ?? 0, cities: row?.cities ?? 0 }
}

export interface OtherStats {
  posts: number
  /** Posts dela que chegaram a você por drift de alguém. */
  reached: number
  /** Posts seus que ela espalhou. */
  spreadMine: number
  /** Cidade do post mais recente dela com local (se ela mostra). */
  city: string | null
}

export async function loadOtherStats(pub: string, me: string): Promise<OtherStats> {
  const row = await db.get<{ posts: number; reached: number; spread_mine: number; city: string | null }>(
    `SELECT
       (SELECT COUNT(*) FROM posts WHERE author_pub = ?) AS posts,
       (SELECT COUNT(DISTINCT p.id) FROM posts p JOIN spreads s ON s.post_id = p.id
          WHERE p.author_pub = ? AND s.spreader_pub <> ?) AS reached,
       (SELECT COUNT(*) FROM spreads s JOIN posts p ON p.id = s.post_id
          WHERE s.spreader_pub = ? AND p.author_pub = ?) AS spread_mine,
       (SELECT json_extract(location, '$.city') FROM posts
          WHERE author_pub = ? AND location IS NOT NULL ORDER BY created_at DESC LIMIT 1) AS city`,
    [pub, pub, pub, pub, me, pub],
  )
  return {
    posts: row?.posts ?? 0,
    reached: row?.reached ?? 0,
    spreadMine: row?.spread_mine ?? 0,
    city: row?.city ?? null,
  }
}

export interface PostTile {
  id: string
  text: string
  imageUrl: string | null
  /** Pessoas que espalharam (drift). Nunca sinks. */
  spreads: number
  cities: number
}

function firstImageOf(content: string): string | null {
  try {
    const parsed = JSON.parse(content) as unknown
    const subs = Array.isArray(parsed)
      ? parsed
      : (parsed as { subposts?: unknown[] } | null)?.subposts ?? []
    for (const sp of subs as { imageUrl?: unknown }[]) {
      if (typeof sp?.imageUrl === 'string' && sp.imageUrl) return sp.imageUrl
    }
  } catch {
    /* texto puro */
  }
  return null
}

async function withCities(rows: { id: string; content: string; spreads: number | null }[]): Promise<PostTile[]> {
  if (rows.length === 0) return []
  const marks = rows.map(() => '?').join(',')
  const cityRows = await db.exec<{ post_id: string; n: number }>(
    `SELECT post_id, COUNT(DISTINCT json_extract(location, '$.city')) AS n FROM spreads
      WHERE post_id IN (${marks}) AND location IS NOT NULL GROUP BY post_id`,
    rows.map((r) => r.id),
  )
  const byId = new Map(cityRows.map((r) => [r.post_id, r.n]))
  return rows.map((r) => ({
    id: r.id,
    text: firstTextOf(r.content),
    imageUrl: firstImageOf(r.content),
    spreads: r.spreads ?? 0,
    cities: byId.get(r.id) ?? 0,
  }))
}

/** Posts de uma pessoa, mais novos primeiro. */
export async function loadAuthorPosts(pub: string, limit = 30): Promise<PostTile[]> {
  const rows = await db.exec<{ id: string; content: string; spreads: number | null }>(
    `SELECT id, content, spreads FROM posts WHERE author_pub = ? ORDER BY created_at DESC LIMIT ?`,
    [pub, limit],
  )
  return withCities(rows)
}

/** Posts fixados neste aparelho (de uma pessoa, ou todos). */
export async function loadPinnedPosts(authorPub?: string, limit = 30): Promise<PostTile[]> {
  const rows = await db.exec<{ id: string; content: string; spreads: number | null }>(
    authorPub
      ? `SELECT p.id, p.content, p.spreads FROM pinned x JOIN posts p ON p.id = x.post_id
          WHERE p.author_pub = ? ORDER BY x.pinned_at DESC LIMIT ?`
      : `SELECT p.id, p.content, p.spreads FROM pinned x JOIN posts p ON p.id = x.post_id
          ORDER BY x.pinned_at DESC LIMIT ?`,
    authorPub ? [authorPub, limit] : [limit],
  )
  return withCities(rows)
}

export const WEEKS = 12
/** Abaixo disto, a cidade some e a contagem vai para o país (k-anonimato). */
export const MIN_PEOPLE_PER_CITY = 3

export interface Stats16e {
  posts: number
  spreaders: number
  cities: number
  /** Pessoas distintas que espalharam, por semana; índice 0 = há 11 semanas, último = esta. */
  weekly: number[]
  /** Lugares com mais gente; cidades com menos de 3 pessoas viram o país. */
  places: { name: string; people: number }[]
}

/** Estatísticas da tela 16e (só para o próprio perfil). */
export async function loadStats16e(pub: string, nowSec: number = Math.floor(Date.now() / 1000)): Promise<Stats16e> {
  const base = await loadOwnStats(pub)
  const since = nowSec - WEEKS * 7 * 86400
  const rows = await db.exec<{ spreader_pub: string; created_at: number; city: string | null; country: string | null }>(
    `SELECT s.spreader_pub, s.created_at,
            json_extract(s.location, '$.city') AS city,
            json_extract(s.location, '$.country') AS country
       FROM spreads s JOIN posts p ON p.id = s.post_id
      WHERE p.author_pub = ? AND s.spreader_pub <> ? AND s.created_at >= ?`,
    [pub, pub, since],
  )
  return { ...base, ...aggregateStats(rows, nowSec) }
}

/** Parte pura de 16e (testável): semanas e lugares com k-anonimato. */
export function aggregateStats(
  rows: { spreader_pub: string; created_at: number; city: string | null; country: string | null }[],
  nowSec: number,
): { weekly: number[]; places: { name: string; people: number }[] } {
  const weeks: Set<string>[] = Array.from({ length: WEEKS }, () => new Set<string>())
  const byCity = new Map<string, { country: string | null; people: Set<string> }>()
  for (const r of rows) {
    const t = r.created_at > 1e12 ? Math.floor(r.created_at / 1000) : r.created_at
    const ago = Math.floor((nowSec - t) / (7 * 86400))
    if (ago >= 0 && ago < WEEKS) weeks[WEEKS - 1 - ago]!.add(r.spreader_pub)
    if (r.city) {
      const e = byCity.get(r.city) ?? { country: r.country, people: new Set<string>() }
      e.people.add(r.spreader_pub)
      byCity.set(r.city, e)
    }
  }
  const places = new Map<string, Set<string>>()
  for (const [city, e] of byCity) {
    const name = e.people.size >= MIN_PEOPLE_PER_CITY ? city : e.country ? `${e.country} (país)` : null
    if (!name) continue
    const set = places.get(name) ?? new Set<string>()
    for (const p of e.people) set.add(p)
    places.set(name, set)
  }
  return {
    weekly: weeks.map((s) => s.size),
    places: [...places.entries()]
      .map(([name, s]) => ({ name, people: s.size }))
      // o país também precisa de 3 pessoas para aparecer
      .filter((p) => p.people >= MIN_PEOPLE_PER_CITY)
      .sort((a, b) => b.people - a.people || a.name.localeCompare(b.name))
      .slice(0, 4),
  }
}
