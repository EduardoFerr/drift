/**
 * Leitura do SQLite local para Mapa, Caminho e Atividade (v3.1).
 *
 * Só lê `posts`, `spreads`, `comments`, `follows` e `users_metadata`.
 * `follows` também dá o "quem passou para quem" (loadFollowLinks).
 * Nenhum número de Sink aparece nessas telas: `buries` só entra pela regra
 * única (`countedSpreaderSql`), para tirar da conta quem deu Sink depois. Contraprova em tests/v31-leva-5-*.test.ts.
 */

import { db } from '../../lib/db'
import { parseSubposts } from '../../lib/feed'
import type { GeoPoint } from '../../types/drift'
import type { ActivityEvent } from '../../lib/activity'
import type { AreaPostInput, AreaSpreadInput } from '../../lib/map-view'
import type { FollowLink, PathInput } from '../../lib/post-path'
import { countedSpreaderParams, countedSpreaderSql, firstSpreadCols, spreaderCountsSql, visibleSpreaderSql } from '../../lib/post-reach'

type Loc = Pick<GeoPoint, 'lat' | 'lng'>

export function parseLoc(raw: string | null | undefined): Loc | null {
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

/** Nome exibível: display_name, name, ou "anon…xxxxxx" (como o AuthorChip). */
export function fallbackName(pub: string): string {
  return `anon…${pub.slice(-6)}`
}

export async function loadNames(pubs: Iterable<string>): Promise<Map<string, string>> {
  const list = [...new Set(pubs)]
  const out = new Map<string, string>()
  for (let i = 0; i < list.length; i += 400) {
    const chunk = list.slice(i, i + 400)
    if (chunk.length === 0) continue
    const rows = await db.exec<{ npub: string; display_name: string | null; name: string | null }>(
      `SELECT npub, display_name, name FROM users_metadata WHERE npub IN (${chunk.map(() => '?').join(',')})`,
      chunk,
    )
    for (const r of rows) {
      const n = (r.display_name ?? '').trim() || (r.name ?? '').trim()
      if (n) out.set(r.npub, n)
    }
  }
  return out
}

/** Global / Sua rede: posts com local desde `since`. */
export async function loadAreaPosts(since: number, followerPub?: string): Promise<AreaPostInput[]> {
  const rows = followerPub
    ? await db.exec<{ id: string; author_pub: string; created_at: number; location: string | null }>(
        `SELECT id, author_pub, created_at, location FROM posts
         WHERE location IS NOT NULL AND created_at >= ? AND score > -999
           AND author_pub NOT IN (SELECT npub FROM blocked)
           AND author_pub IN (SELECT following_pub FROM follows WHERE follower_pub = ?)
         ORDER BY created_at ASC LIMIT 5000`,
        [since, followerPub],
      )
    : await db.exec<{ id: string; author_pub: string; created_at: number; location: string | null }>(
        `SELECT id, author_pub, created_at, location FROM posts
         WHERE location IS NOT NULL AND created_at >= ? AND score > -999
           AND author_pub NOT IN (SELECT npub FROM blocked)
         ORDER BY created_at ASC LIMIT 5000`,
        [since],
      )
  return rows.map((r) => ({ id: r.id, authorPub: r.author_pub, createdAt: r.created_at, location: parseLoc(r.location) }))
}

/**
 * Malha do Mapa (Global / Sua rede): Drifts desde `since` com local dos
 * dois lados — do post (autor) e de quem espalhou. Com `followerPub`,
 * só a sua rede: Drifts de quem você segue ou em posts de quem você segue.
 */
export async function loadAreaSpreads(since: number, followerPub?: string): Promise<AreaSpreadInput[]> {
  type Row = { post_id: string; author_pub: string; from_loc: string | null; spreader_pub: string; to_loc: string | null; created_at: number; counts: number }
  // Primeira chegada de cada pessoa (revisão A3), como o Caminho.
  // Exercício 2026-12-11: todo Drift mantido entra (conta nova sai em linha
  // clara, `counts` = 0); bloqueio e Sink depois do Drift continuam fora.
  // No limite de 3000, quem conta vem primeiro: linha clara nunca tira do
  // Mapa um Drift que entra em "espalharam" (revisão do PR #17).
  const base = `SELECT * FROM (SELECT s.post_id, p.author_pub, p.location AS from_loc, s.spreader_pub,
         CASE WHEN s.first_at IS NULL THEN s.location ELSE s.first_location END AS to_loc,
         COALESCE(s.first_at, s.created_at) AS created_at,
         CASE WHEN ${spreaderCountsSql('s')} THEN 1 ELSE 0 END AS counts
       FROM spreads s JOIN posts p ON p.id = s.post_id
       WHERE p.location IS NOT NULL AND p.score > -999
         AND p.author_pub NOT IN (SELECT npub FROM blocked)
         AND ${visibleSpreaderSql('s')}) s
       WHERE s.created_at >= ? AND s.to_loc IS NOT NULL`
  const rows = followerPub
    ? await db.exec<Row>(
        `${base}
           AND (s.spreader_pub IN (SELECT following_pub FROM follows WHERE follower_pub = ?)
             OR p.author_pub IN (SELECT following_pub FROM follows WHERE follower_pub = ?))
         ORDER BY s.counts DESC, s.created_at ASC LIMIT 3000`,
        [...countedSpreaderParams, since, followerPub, followerPub],
      )
    : await db.exec<Row>(`${base} ORDER BY s.counts DESC, s.created_at ASC LIMIT 3000`, [...countedSpreaderParams, since])
  return rows.map((r) => ({
    postId: r.post_id,
    authorPub: r.author_pub,
    from: parseLoc(r.from_loc),
    spreaderPub: r.spreader_pub,
    to: parseLoc(r.to_loc),
    createdAt: r.created_at,
    counts: r.counts !== 0,
  }))
}

/**
 * Laços "quem segue quem" entre as pessoas dadas (os dois lados no
 * conjunto), da tabela `follows` (kind 3 público, já local). Base do
 * "quem passou para quem" do Caminho e da Atividade.
 */
export async function loadFollowLinks(pubs: Iterable<string>): Promise<FollowLink[]> {
  const list = [...new Set(pubs)]
  if (list.length < 2) return []
  const inSet = new Set(list)
  const out: FollowLink[] = []
  // Até 450 pessoas: uma consulta com os dois lados no IN (≤ 900 parâmetros).
  // Mais que isso: por blocos de quem segue, filtrando o outro lado aqui.
  if (list.length <= 450) {
    const marks = list.map(() => '?').join(',')
    const rows = await db.exec<{ follower_pub: string; following_pub: string }>(
      `SELECT follower_pub, following_pub FROM follows WHERE follower_pub IN (${marks}) AND following_pub IN (${marks})`,
      [...list, ...list],
    )
    for (const r of rows) if (r.follower_pub !== r.following_pub) out.push([r.follower_pub, r.following_pub])
    return out
  }
  for (let i = 0; i < list.length; i += 400) {
    const chunk = list.slice(i, i + 400)
    const rows = await db.exec<{ follower_pub: string; following_pub: string }>(
      `SELECT follower_pub, following_pub FROM follows WHERE follower_pub IN (${chunk.map(() => '?').join(',')})`,
      chunk,
    )
    for (const r of rows) {
      if (r.follower_pub !== r.following_pub && inSet.has(r.following_pub)) out.push([r.follower_pub, r.following_pub])
    }
  }
  return out
}

export async function countFollows(followerPub: string): Promise<number> {
  const row = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM follows WHERE follower_pub = ?`, [followerPub])
  return row?.n ?? 0
}

export interface LoadedPost {
  input: PathInput
  text: string
  /**
   * Drifts mantidos de quem ainda não conta (conta nova). Ficam FORA de
   * `input.spreads` (números do Caminho) e só entram no desenho do Mapa,
   * em linha clara (exercício 2026-12-11).
   */
  newSpreads: PathInput['spreads']
}

/** Post + Drifts + conversa + laços de seguir, para o Caminho e o modo "Este post". */
export async function loadPostPath(postId: string): Promise<LoadedPost | null> {
  const post = await db.get<{ id: string; author_pub: string; created_at: number; location: string | null; content: string }>(
    `SELECT id, author_pub, created_at, location, content FROM posts WHERE id = ?`,
    [postId],
  )
  if (!post) return null
  const [spreads, comments] = await Promise.all([
    db.exec<{ spreader_pub: string; created_at: number; location: string | null; counts: number }>(
      // RS-02: o Caminho e "Este post" contam só quem tem Drift que vale;
      // quem ainda não conta vem marcado (`counts` = 0) só para o desenho.
      `SELECT s.spreader_pub, ${firstSpreadCols('s')},
          CASE WHEN ${spreaderCountsSql('s')} THEN 1 ELSE 0 END AS counts
        FROM spreads s
        WHERE s.post_id = ? AND ${visibleSpreaderSql('s')} ORDER BY 2 ASC`,
      [...countedSpreaderParams, postId],
    ),
    db.exec<{ author_pub: string; created_at: number }>(
      `SELECT author_pub, created_at FROM comments WHERE post_id = ? AND score > -999 ORDER BY created_at ASC`,
      [postId],
    ),
  ])
  const counted = spreads.filter((s) => s.counts !== 0)
  const toInput = (s: (typeof spreads)[number]) => ({ pub: s.spreader_pub, createdAt: s.created_at, location: parseLoc(s.location) })
  const follows = await loadFollowLinks([post.author_pub, ...spreads.map((s) => s.spreader_pub)]).catch(() => [])
  return {
    text: postText(post.content),
    input: {
      post: { id: post.id, authorPub: post.author_pub, createdAt: post.created_at, location: parseLoc(post.location) },
      spreads: counted.map(toInput),
      comments: comments.map((c) => ({ pub: c.author_pub, createdAt: c.created_at })),
      follows,
    },
    newSpreads: spreads.filter((s) => s.counts === 0).map(toInput),
  }
}

/** Primeiro texto do post (para o resumo do topo). */
export function postText(content: string): string {
  try {
    const subs = parseSubposts(content)
    const t = subs.map((s) => s.text ?? '').find((x) => x.trim())
    return (t ?? '').trim()
  } catch {
    return ''
  }
}

/** Eventos da Atividade de `me` (posts seus, Drifts e respostas neles, seguidores). */
export async function loadActivityEvents(me: string): Promise<ActivityEvent[]> {
  const [posts, spreads, comments, follows] = await Promise.all([
    db.exec<{ id: string; created_at: number; location: string | null }>(
      `SELECT id, created_at, location FROM posts WHERE author_pub = ? ORDER BY created_at DESC LIMIT 300`,
      [me],
    ),
    db.exec<{ id: number; post_id: string; spreader_pub: string; created_at: number; location: string | null; event_id: string }>(
      // Regra única do alcance (revisão B1): conta nova, bloqueio e Sink
      // depois do Drift ficam de fora, como no card e no Caminho.
      `SELECT s.id, s.post_id, s.spreader_pub, ${firstSpreadCols('s')}, s.event_id
       FROM spreads s JOIN posts p ON p.id = s.post_id
       WHERE p.author_pub = ? AND ${countedSpreaderSql('s')} ORDER BY 4 DESC LIMIT 3000`,
      [me, ...countedSpreaderParams],
    ),
    db.exec<{ id: string; post_id: string; author_pub: string; created_at: number; content: string }>(
      `SELECT c.id, c.post_id, c.author_pub, c.created_at, c.content
       FROM comments c JOIN posts p ON p.id = c.post_id
       WHERE p.author_pub = ? AND c.author_pub != ? AND c.score > -999
       ORDER BY c.created_at DESC LIMIT 300`,
      [me, me],
    ),
    db.exec<{ follower_pub: string; created_at: number }>(
      `SELECT follower_pub, created_at FROM follows WHERE following_pub = ? ORDER BY created_at DESC LIMIT 300`,
      [me],
    ),
  ])
  const out: ActivityEvent[] = []
  for (const p of posts) out.push({ kind: 9078, id: p.id, postId: p.id, pubkey: me, created_at: p.created_at, location: parseLoc(p.location) })
  for (const s of spreads) out.push({ kind: 9079, id: s.event_id || `s${s.id}`, postId: s.post_id, pubkey: s.spreader_pub, created_at: s.created_at, location: parseLoc(s.location) })
  for (const c of comments) out.push({ kind: 1111, id: c.id, postId: c.post_id, pubkey: c.author_pub, created_at: c.created_at, content: c.content })
  for (const f of follows) out.push({ kind: 3, id: `f:${f.follower_pub}`, pubkey: f.follower_pub, created_at: f.created_at, followed: me })
  return out
}
