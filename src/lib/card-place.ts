/**
 * Lugar da linha de tag do card ("Notícias · Bahia").
 *
 * O app publica a tag `location` com `city`/`country` vazios (geolocation.ts):
 * o nome vem de lat/lng pelo gazetteer local (map-places), como no Mapa, no
 * Caminho e no Perfil. Ler `post.location.city` deixava o card sempre em
 * "Deriva" (exercício em produção, B4).
 *
 * Exibição: a mesma regra do Mapa para um ponto só — k-anonimato K ≥ 3
 * (`assignDisplayPlaces`). Um post sozinho nunca junta 3 pessoas, então o
 * card mostra o estado (Brasil) ou o país (fora), nunca a cidade. Assim o
 * card não mostra o que o Mapa e o Caminho não mostram (higiene de exibição:
 * o evento publicado já leva lat/lng; ver map-places.ts). Balde sem nome
 * ("Região 20° S, 45° O") não vira tag: fica "Deriva".
 *
 * Perf (entry ≤ 250 KB): map-places traz o gazetteer, então entra por
 * import dinâmico, como o alcance da ReachPill (post-reach.ts). O resultado
 * fica num cache síncrono: depois do primeiro card, os outros já montam com
 * o lugar, sem piscar "Deriva".
 */
import type { GeoPoint } from '../types/drift'

type Point = Pick<GeoPoint, 'lat' | 'lng'>

const CACHE_MAX = 500
const cache = new Map<string, string | null>()

function keyOf(p: Point): string {
  return `${p.lat},${p.lng}`
}

/** Ponto utilizável (lat/lng finitos)? */
export function validPoint(p: Partial<Point> | null | undefined): p is Point {
  return (
    !!p &&
    typeof p.lat === 'number' &&
    typeof p.lng === 'number' &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng)
  )
}

/** Lugar já resolvido (síncrono). `undefined` = ainda não resolvido. */
export function cachedCardPlace(p: Point): string | null | undefined {
  return cache.get(keyOf(p))
}

/** Resolve o lugar do card a partir de lat/lng (carrega o gazetteer sob demanda). */
export async function loadCardPlace(p: Point): Promise<string | null> {
  const k = keyOf(p)
  const hit = cache.get(k)
  if (hit !== undefined) return hit
  const { assignDisplayPlaces } = await import('./map-places')
  // Um ponto, uma pessoa: k-anonimato sobe para a região (regra do Mapa).
  const place = assignDisplayPlaces([p], (x) => x, () => 'author')[0] ?? null
  const label = place && place.regionKind !== 'região' ? place.label : null
  cache.set(k, label)
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string)
  return label
}

/** Só para testes. */
export function __clearCardPlaceCache(): void {
  cache.clear()
}
