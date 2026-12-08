/**
 * Seguindo vazio (01c): "Comece por quem já passou posts para você".
 * Sugere quem mais deu drift nos posts que chegaram aqui (tabela local
 * `spreads`), sem você e sem quem você já segue. Tudo local.
 */
import { db } from './db'

export interface FollowSuggestion {
  pub: string
  spreads: number
}

/** Puro: ordena e filtra as linhas da consulta. */
export function pickSuggestions(
  rows: readonly { spreader_pub: string; n: number }[],
  me: string | null,
  following: ReadonlySet<string>,
  limit = 3,
): FollowSuggestion[] {
  return rows
    .filter((r) => r.spreader_pub !== me && !following.has(r.spreader_pub))
    .sort((a, b) => b.n - a.n || a.spreader_pub.localeCompare(b.spreader_pub))
    .slice(0, limit)
    .map((r) => ({ pub: r.spreader_pub, spreads: r.n }))
}

export async function loadFollowSuggestions(
  me: string | null,
  following: ReadonlySet<string>,
  limit = 3,
): Promise<FollowSuggestion[]> {
  const rows = await db.exec<{ spreader_pub: string; n: number }>(
    'SELECT spreader_pub, COUNT(*) AS n FROM spreads GROUP BY spreader_pub ORDER BY n DESC LIMIT 40',
  )
  return pickSuggestions(rows, me, following, limit)
}

export function suggestionReason(n: number): string {
  return n === 1 ? 'espalhou 1 post' : `espalhou ${n} posts`
}
