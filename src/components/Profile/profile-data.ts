/**
 * Consultas locais do Perfil v3.1 (07a, 07b, 16e). Tudo do SQLite deste
 * aparelho; nada sai. Nenhuma consulta conta sinks: nenhum número de sink
 * aparece no Perfil (regra de produto v3.1).
 *
 * `spreads.created_at` e `posts.created_at` estão em segundos unix.
 */
import { db } from '../../lib/db'
import { assignDisplayPlaces, countDisplayPlaces, K_ANON, resolvePlace } from '../../lib/map-places'
import { derivePostPath, reachFromPath } from '../../lib/post-path'
import { countedSpreaderParams, countedSpreaderSql, firstSpreadCols } from '../../lib/post-reach'
import { firstTextOf } from './profile-utils'
import { scaledSec } from '../../config/time-scale'

/** 1 semana do app em segundos reais (escala em config/time-scale.ts; 1 em produção). */
const APP_WEEK_S = scaledSec(7 * 86400)

// Rodada 2 (item 5): "cidades" segue a regra única do alcance
// (`reachFromPath`): lugares EXIBIDOS (k-anonimato K = 3) entre a origem e
// quem espalhou, lidos de lat/lng. O app grava `city` vazia no local, então
// nada aqui lê o nome da cidade de dentro do JSON.

type Loc = { lat: number; lng: number }

function parseLoc(raw: string | null | undefined): Loc | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as { lat?: unknown; lng?: unknown }
    if (typeof v.lat !== 'number' || typeof v.lng !== 'number') return null
    if (!Number.isFinite(v.lat) || !Number.isFinite(v.lng)) return null
    return { lat: v.lat, lng: v.lng }
  } catch {
    return null
  }
}

function marks(n: number): string {
  return Array.from({ length: n }, () => '?').join(',')
}

export interface OwnStats {
  posts: number
  /** Pessoas (distintas, fora você) que deram drift em posts seus. */
  spreaders: number
  /**
   * Lugares exibidos (k-anônimos) entre a origem e quem espalhou, somando
   * todos os seus posts que alguém espalhou — a mesma regra do card.
   */
  cities: number
}

export async function loadOwnStats(pub: string): Promise<OwnStats> {
  // Exercício em produção (B1/B2, 2026-12-11): o cabeçalho e as Estatísticas
  // contavam TODAS as linhas de `spreads` ("4 espalharam seus posts" com o
  // card, o Caminho e a Atividade dizendo 0). Agora a regra é a única do
  // alcance (`countedSpreaderSql`): conta nova (peso < 4 / < 2 semanas),
  // gente bloqueada e quem deu Sink depois do Drift ficam de fora; o lugar
  // é o da 1ª chegada (`firstSpreadCols`), como no card.
  const [row, reachRows] = await Promise.all([
    db.get<{ posts: number; spreaders: number }>(
      `SELECT
         (SELECT COUNT(*) FROM posts WHERE author_pub = ?) AS posts,
         (SELECT COUNT(DISTINCT s.spreader_pub) FROM spreads s JOIN posts p ON p.id = s.post_id
            WHERE p.author_pub = ? AND s.spreader_pub <> ? AND ${countedSpreaderSql('s')}) AS spreaders`,
      [pub, pub, pub, ...countedSpreaderParams],
    ),
    db.exec<{ post_id: string; post_location: string | null; spreader_pub: string; location: string | null }>(
      `SELECT s.post_id, p.location AS post_location, s.spreader_pub, ${firstSpreadCols('s')}
         FROM spreads s JOIN posts p ON p.id = s.post_id
        WHERE p.author_pub = ? AND s.spreader_pub <> ? AND ${countedSpreaderSql('s')}`,
      [pub, pub, ...countedSpreaderParams],
    ),
  ])
  // Origem de cada post que alguém (que conta) espalhou + cada pessoa que
  // espalhou: o mesmo conjunto do `reachFromPath` do card — post sem ninguém
  // que conte não traz a origem, então "cidades" é 0 quando "espalharam" é 0.
  const points: { pub: string; loc: Loc | null }[] = []
  const origins = new Set<string>()
  for (const r of reachRows) {
    if (!origins.has(r.post_id)) {
      origins.add(r.post_id)
      points.push({ pub, loc: parseLoc(r.post_location) })
    }
    points.push({ pub: r.spreader_pub, loc: parseLoc(r.location) })
  }
  const spreaders = row?.spreaders ?? 0
  return { posts: row?.posts ?? 0, spreaders, cities: spreaders > 0 ? countDisplayPlaces(points) : 0 }
}

export interface OtherStats {
  posts: number
  /** Posts dela que chegaram a você por drift de alguém (que conta). */
  reached: number
  /**
   * Posts seus que ela espalhou — pela regra única do alcance: se ela deu
   * Sink depois do Drift (ação líquida = Sink), se você a bloqueou ou se a
   * conta dela ainda não tem Drift que vale, o post não conta aqui, como
   * não conta no card nem no Caminho desse post.
   */
  spreadMine: number
  /**
   * Lugar do post mais recente dela com local (se ela mostra), com o mesmo
   * k-anonimato do mapa: uma pessoa só nunca nomeia a cidade — sobe para o
   * estado (ou país).
   */
  city: string | null
}

export async function loadOtherStats(pub: string, me: string): Promise<OtherStats> {
  const row = await db.get<{ posts: number; reached: number; spread_mine: number; last_location: string | null }>(
    `SELECT
       (SELECT COUNT(*) FROM posts WHERE author_pub = ?) AS posts,
       (SELECT COUNT(DISTINCT p.id) FROM posts p JOIN spreads s ON s.post_id = p.id
          WHERE p.author_pub = ? AND s.spreader_pub <> ? AND ${countedSpreaderSql('s')}) AS reached,
       (SELECT COUNT(DISTINCT p.id) FROM spreads s JOIN posts p ON p.id = s.post_id
          WHERE s.spreader_pub = ? AND p.author_pub = ? AND ${countedSpreaderSql('s')}) AS spread_mine,
       (SELECT location FROM posts
          WHERE author_pub = ? AND location IS NOT NULL ORDER BY created_at DESC LIMIT 1) AS last_location`,
    [pub, pub, pub, ...countedSpreaderParams, pub, me, ...countedSpreaderParams, pub],
  )
  const where = parseLoc(row?.last_location)
  const place = where ? assignDisplayPlaces([where], (x) => x, () => pub)[0] ?? null : null
  return {
    posts: row?.posts ?? 0,
    reached: row?.reached ?? 0,
    spreadMine: row?.spread_mine ?? 0,
    city: place?.label ?? null,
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

/**
 * Alcance de cada miniatura pela regra única (`reachFromPath`): pessoas =
 * quem espalhou; cidades = lugares exibidos entre a origem e quem espalhou.
 */
async function withCities(rows: { id: string; content: string; spreads: number | null }[]): Promise<PostTile[]> {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const [posts, spreads] = await Promise.all([
    db.exec<{ id: string; author_pub: string; created_at: number; location: string | null }>(
      `SELECT id, author_pub, created_at, location FROM posts WHERE id IN (${marks(ids.length)})`,
      ids,
    ),
    // Só quem tem DRIFT que conta (QA RS-02), como o card.
    db.exec<{ post_id: string; spreader_pub: string; created_at: number; location: string | null }>(
      `SELECT s.post_id, s.spreader_pub, ${firstSpreadCols('s')} FROM spreads s
        WHERE s.post_id IN (${marks(ids.length)}) AND ${countedSpreaderSql('s')}`,
      [...ids, ...countedSpreaderParams],
    ),
  ])
  const postById = new Map(posts.map((p) => [p.id, p]))
  const spreadsByPost = new Map<string, typeof spreads>()
  for (const s of spreads) {
    const arr = spreadsByPost.get(s.post_id)
    if (arr) arr.push(s)
    else spreadsByPost.set(s.post_id, [s])
  }
  return rows.map((r) => {
    const post = postById.get(r.id)
    const reach = post
      ? reachFromPath(derivePostPath({
          post: { id: r.id, authorPub: post.author_pub, createdAt: post.created_at, location: parseLoc(post.location) },
          spreads: (spreadsByPost.get(r.id) ?? []).map((s) => ({ pub: s.spreader_pub, createdAt: s.created_at, location: parseLoc(s.location) })),
        }))
      : null
    return {
      id: r.id,
      text: firstTextOf(r.content),
      imageUrl: firstImageOf(r.content),
      spreads: reach ? reach.people : r.spreads ?? 0,
      cities: reach ? reach.cities : 0,
    }
  })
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
/** Abaixo disto, a cidade some e a contagem vai para a região. Mesmo K do Mapa. */
export const MIN_PEOPLE_PER_CITY = K_ANON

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
  const since = nowSec - WEEKS * APP_WEEK_S
  // Regra única do alcance (B1): só quem conta, na 1ª chegada (hora e
  // lugar), como o card e o Caminho.
  const raw = await db.exec<{ spreader_pub: string; created_at: number; location: string | null }>(
    `SELECT * FROM (
       SELECT s.spreader_pub, ${firstSpreadCols('s')}
         FROM spreads s JOIN posts p ON p.id = s.post_id
        WHERE p.author_pub = ? AND s.spreader_pub <> ? AND ${countedSpreaderSql('s')}
     ) WHERE created_at >= ?`,
    [pub, pub, ...countedSpreaderParams, since],
  )
  // Lugar de lat/lng pelo gazetteer local (o mesmo do mapa); o k-anonimato
  // fica com aggregateStats (cidade com < 3 pessoas sobe para o estado/país).
  const rows = raw.map((r) => {
    const where = parseLoc(r.location)
    const resolved = where ? resolvePlace(where) : null
    return {
      spreader_pub: r.spreader_pub,
      created_at: r.created_at,
      city: resolved?.city?.label ?? null,
      country: null,
      region: resolved?.region.label ?? null,
    }
  })
  return { ...base, ...aggregateStats(rows, nowSec) }
}

/** Parte pura de 16e (testável): semanas e lugares com k-anonimato. */
export function aggregateStats(
  rows: {
    spreader_pub: string
    created_at: number
    city: string | null
    country: string | null
    /** Estado/país já com nome exibível (ex.: "Bahia"); tem prioridade sobre `country`. */
    region?: string | null
  }[],
  nowSec: number,
): { weekly: number[]; places: { name: string; people: number }[] } {
  const weeks: Set<string>[] = Array.from({ length: WEEKS }, () => new Set<string>())
  const byCity = new Map<string, { country: string | null; region: string | null; people: Set<string> }>()
  const places = new Map<string, Set<string>>()
  const addTo = (name: string, who: Iterable<string>) => {
    const set = places.get(name) ?? new Set<string>()
    for (const p of who) set.add(p)
    places.set(name, set)
  }
  for (const r of rows) {
    const t = r.created_at > 1e12 ? Math.floor(r.created_at / 1000) : r.created_at
    const ago = Math.floor((nowSec - t) / APP_WEEK_S)
    if (ago >= 0 && ago < WEEKS) weeks[WEEKS - 1 - ago]!.add(r.spreader_pub)
    if (r.city) {
      const e = byCity.get(r.city) ?? { country: r.country, region: r.region ?? null, people: new Set<string>() }
      e.people.add(r.spreader_pub)
      byCity.set(r.city, e)
    } else if (r.region) {
      // Ponto grosso (sem cidade): já é o estado/país.
      addTo(r.region, [r.spreader_pub])
    }
  }
  for (const [city, e] of byCity) {
    const name = e.people.size >= MIN_PEOPLE_PER_CITY ? city : e.region ?? (e.country ? `${e.country} (país)` : null)
    if (!name) continue
    addTo(name, e.people)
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
