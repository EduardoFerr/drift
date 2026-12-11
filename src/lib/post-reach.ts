/**
 * Alcance do post (de-para v3.1, "Alcance do post"): "214 espalharam ·
 * 31 cidades".
 *
 * Rodada 2 (item 5): UMA regra só, a mesma do Caminho, da Atividade, do
 * Mapa e do Perfil — `reachFromPath` (post-path.ts):
 *   - pessoas = quem espalhou (distintas, sem o autor);
 *   - cidades = lugares distintos EXIBIDOS (k-anonimato K = 3) entre a
 *     origem e quem espalhou, mostrado só quando alguém espalhou.
 * O app grava `city` vazia no local (geolocation.ts), então nada aqui lê
 * o nome da cidade do evento: o lugar vem de lat/lng pelo gazetteer local.
 * Sink nunca entra aqui. Só conta quem tem Drift que vale (RS-02).
 */
import { db } from './db'
import type { PostPath } from './post-path'
import { VOTE_MIN_ANTIQUITY_WEEKS, VOTE_MIN_WEIGHT } from './vote-rules'

/**
 * QA RS-02 (2026-12): o "N espalharam" que os OUTROS veem conta só quem
 * tem DRIFT que vale no score (`ranking.ts:countsAsSupport` — peso ≥ 4 e
 * 2 semanas de âncora). Sem isto, 200 chaves novas faziam um golpe de
 * score 0 exibir "200 espalharam": prova social fabricada, de graça.
 *
 * Condição SQL sobre uma linha de `spreads` com alias `alias`; os dois
 * parâmetros vêm de `countedSpreaderParams`. `users.weight − engagement`
 * é a antiguidade (ver `events.ts:recomputeRankingOnce`).
 */
export function countedSpreaderSql(alias: string): string {
  // Revisão 2026-12-10 (A2): também saem quem você bloqueou (schema.sql:
  // "bloquear = esconder posts E spreads/buries") e quem deu Sink depois do
  // Drift — a ação líquida é Sink (empate: Sink vence, como em ranking.ts).
  // Nenhum número de Sink aparece: o Sink só tira a pessoa da conta.
  return `${spreaderCountsSql(alias)}
    AND ${visibleSpreaderSql(alias)}`
}

/**
 * A trava anti-fraude sozinha (peso e antiguidade mínimos), como expressão
 * booleana. Usa os dois parâmetros de `countedSpreaderParams`.
 */
export function spreaderCountsSql(alias: string): string {
  return `EXISTS (SELECT 1 FROM users u WHERE u.npub = ${alias}.spreader_pub
    AND u.weight >= ? AND u.weight - u.engagement >= ? - 1e-9)`
}

/**
 * Exercício em produção (2026-12-11): o Mapa desenha TODO Drift que a pessoa
 * ainda mantém — inclusive de conta nova, em linha clara —, mas nunca de quem
 * você bloqueou nem de quem deu Sink depois. Sem parâmetros. Os números
 * ("N espalharam", "N pessoas") continuam com `countedSpreaderSql`.
 */
export function visibleSpreaderSql(alias: string): string {
  return `NOT EXISTS (SELECT 1 FROM blocked bl WHERE bl.npub = ${alias}.spreader_pub)
    AND NOT EXISTS (SELECT 1 FROM buries bu WHERE bu.post_id = ${alias}.post_id
      AND bu.burier_pub = ${alias}.spreader_pub AND bu.created_at >= ${alias}.created_at)`
}

/**
 * Revisão A3: a malha usa a PRIMEIRA chegada de cada pessoa. A linha de
 * `spreads` guarda o Drift mais recente (ação líquida do ranking); a
 * primeira fica em `first_at`/`first_location` (linhas antigas: null, cai
 * no valor da linha).
 */
export function firstSpreadCols(alias: string): string {
  return `COALESCE(${alias}.first_at, ${alias}.created_at) AS created_at,
    CASE WHEN ${alias}.first_at IS NULL THEN ${alias}.location ELSE ${alias}.first_location END AS location`
}
export const countedSpreaderParams: readonly number[] = [VOTE_MIN_WEIGHT, VOTE_MIN_ANTIQUITY_WEEKS]

export interface PostReach {
  people: number
  cities: number
}

/**
 * A regra única do alcance (pessoas = quem espalhou; cidades = lugares
 * exibidos, só quando alguém espalhou). Mora aqui — e post-path a
 * re-exporta — para que o card (ReachPill, chunk de entrada) não puxe
 * post-path + gazetteer (map-places) estaticamente: `loadPostReach`
 * carrega a derivação sob demanda (perf: entry ≤ 250 KB).
 */
export function reachFromPath(p: Pick<PostPath, 'spreaderCount' | 'placeCount'>): PostReach {
  return { people: p.spreaderCount, cities: p.spreaderCount > 0 ? p.placeCount : 0 }
}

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

/**
 * @deprecated Regra antiga (só quem espalhou, nome da cidade do evento).
 * Nenhuma tela usa mais; fica só para testes antigos. Use `reachFromPath`.
 */
export function cityKey(location: string | null): string | null {
  if (!location) return null
  try {
    const l = JSON.parse(location) as { lat?: number; lng?: number; city?: string; country?: string }
    const city = (l.city ?? '').trim().toLowerCase()
    if (city) return `${city}|${(l.country ?? '').trim().toLowerCase()}`
    if (typeof l.lat !== 'number' || typeof l.lng !== 'number') return null
    if (!Number.isFinite(l.lat) || !Number.isFinite(l.lng)) return null
    return `${l.lat.toFixed(1)},${l.lng.toFixed(1)}`
  } catch {
    return null
  }
}

/**
 * @deprecated Regra antiga (só quem espalhou). Nenhuma tela usa mais; fica
 * só para testes antigos. Use `reachFromPath`.
 */
export function countReach(rows: readonly { spreader_pub: string; location: string | null }[]): PostReach {
  const people = new Set<string>()
  const cities = new Set<string>()
  for (const r of rows) {
    people.add(r.spreader_pub)
    const k = cityKey(r.location)
    if (k) cities.add(k)
  }
  return { people: people.size, cities: cities.size }
}

// Cache por post + estado dos drifts (quantos e o mais recente): o card
// pede o alcance a cada montagem; só refaz a conta quando chega drift novo.
const CACHE_MAX = 500
const cache = new Map<string, { sig: string; reach: PostReach }>()

function remember(postId: string, sig: string, reach: PostReach): void {
  cache.delete(postId)
  cache.set(postId, { sig, reach })
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string)
}

/** Só para testes. */
export function __clearReachCache(): void {
  cache.clear()
}

export async function loadPostReach(postId: string): Promise<PostReach> {
  const [post, spreads] = await Promise.all([
    db.get<{ author_pub: string; created_at: number; location: string | null }>(
      'SELECT author_pub, created_at, location FROM posts WHERE id = ?',
      [postId],
    ),
    db.exec<{ spreader_pub: string; created_at: number; location: string | null }>(
      `SELECT s.spreader_pub, ${firstSpreadCols('s')} FROM spreads s
        WHERE s.post_id = ? AND ${countedSpreaderSql('s')}
        ORDER BY 2 ASC, s.spreader_pub ASC`,
      [postId, ...countedSpreaderParams],
    ),
  ])
  // Assinatura barata (texto) do que entra na conta; a parte cara é casar
  // cada ponto com o gazetteer, e essa só roda quando algo mudou.
  const sig = [
    post?.author_pub ?? '',
    post?.created_at ?? '',
    post?.location ?? '',
    ...spreads.map((s) => `${s.spreader_pub}@${s.created_at}@${s.location ?? ''}`),
  ].join('|')
  const hit = cache.get(postId)
  if (hit && hit.sig === sig) return hit.reach
  // Derivação + gazetteer em chunk próprio (cacheado após o 1º card).
  const { derivePostPath } = await import('./post-path')
  const firstAt = spreads.reduce((m, s) => Math.min(m, s.created_at), Number.POSITIVE_INFINITY)
  const path = derivePostPath({
    post: {
      id: postId,
      // Sem o post no banco: sem origem (só quem espalhou entra).
      authorPub: post?.author_pub ?? '',
      createdAt: post?.created_at ?? (Number.isFinite(firstAt) ? firstAt : 0),
      location: parseLoc(post?.location),
    },
    spreads: spreads.map((s) => ({ pub: s.spreader_pub, createdAt: s.created_at, location: parseLoc(s.location) })),
  })
  const reach = reachFromPath(path)
  remember(postId, sig, reach)
  return reach
}

/** "1 espalhou" / "214 espalharam" — nunca "drifts". */
export function reachPeopleLabel(n: number): string {
  return n === 1 ? 'espalhou' : 'espalharam'
}

export function reachCitiesLabel(n: number): string {
  return n === 1 ? 'cidade' : 'cidades'
}
