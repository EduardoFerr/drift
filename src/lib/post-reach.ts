/**
 * Alcance do post (de-para v3.1, "Alcance do post"): "214 espalharam ·
 * 31 cidades". Pessoas = drifts distintos do post (a tabela `spreads`
 * já é UNIQUE por post+pessoa). Cidades = locais distintos entre quem
 * declarou local: nome da cidade quando o evento traz, senão a célula
 * de ~11 km (lat/lng com 1 casa, a mesma granularidade "cidade" do app).
 * Sink nunca entra aqui.
 */
import { db } from './db'

export interface PostReach {
  people: number
  cities: number
}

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

/** Puro: conta pessoas e cidades a partir das linhas de drift. */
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

export async function loadPostReach(postId: string): Promise<PostReach> {
  const rows = await db.exec<{ spreader_pub: string; location: string | null }>(
    'SELECT spreader_pub, location FROM spreads WHERE post_id = ?',
    [postId],
  )
  return countReach(rows)
}

/** "1 espalhou" / "214 espalharam" — nunca "drifts". */
export function reachPeopleLabel(n: number): string {
  return n === 1 ? 'espalhou' : 'espalharam'
}

export function reachCitiesLabel(n: number): string {
  return n === 1 ? 'cidade' : 'cidades'
}
