/**
 * Utilitários puros do Perfil v3.1 (07a/07b/16d/16e) e das listas (16b).
 * Sem React: testáveis em Node.
 */
import type { UserMetadata } from '../../types/drift'

/**
 * Nome exibível de uma chave. Sem kind 0, o mesmo fallback do resto do
 * app: "anon…" + os 6 últimos caracteres da chave (AuthorChip,
 * ContagionViaChip). Não mudar: é a convenção que liga as telas.
 */
export function profileName(meta: Pick<UserMetadata, 'displayName' | 'name'> | null | undefined, pub: string): string {
  return meta?.displayName?.trim() || meta?.name?.trim() || `anon…${pub.slice(-6)}`
}

/**
 * Iniciais para o avatar sem foto ("Ana Ribeiro" → "AR"). Sem nome devolve
 * '' e o avatar mostra o ícone de pessoa sobre a cor da chave (como
 * Bluesky/X): pedaço de chave ("94", "AA") não diz nada a ninguém.
 * `pub` fica na assinatura por compatibilidade dos chamadores.
 */
export function initialsOf(meta: Pick<UserMetadata, 'displayName' | 'name'> | null | undefined, _pub: string): string {
  const name = meta?.displayName?.trim() || meta?.name?.trim()
  if (!name) return ''
  const words = name.split(/\s+/).filter(Boolean)
  const first = words[0]?.[0] ?? ''
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : (words[0]?.[1] ?? '')
  return (first + last).toUpperCase()
}

/** npub1q8x…4k2m — começo e fim do npub bech32. */
export function shortNpub(npubBech32: string): string {
  if (npubBech32.length <= 16) return npubBech32
  return `${npubBech32.slice(0, 8)}…${npubBech32.slice(-4)}`
}

/** "há 3 dias", "há 2 semanas", "há 1 mês" (pt-BR, sem número exato de segundos). */
export function timeAgoPt(ms: number, now: number = Date.now()): string {
  const s = Math.max(0, Math.floor((now - ms) / 1000))
  if (s < 60) return 'agora'
  const min = Math.floor(s / 60)
  if (min < 60) return `há ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `há ${h} h`
  const d = Math.floor(h / 24)
  if (d < 7) return d === 1 ? 'há 1 dia' : `há ${d} dias`
  if (d < 30) {
    const w = Math.floor(d / 7)
    return w === 1 ? 'há 1 semana' : `há ${w} semanas`
  }
  if (d < 365) {
    const mo = Math.floor(d / 30)
    return mo === 1 ? 'há 1 mês' : `há ${mo} meses`
  }
  const y = Math.floor(d / 365)
  return y === 1 ? 'há 1 ano' : `há ${y} anos`
}

/** Primeiro texto de um post a partir do `content` JSON do SQLite. */
export function firstTextOf(content: string | null | undefined): string {
  if (!content) return ''
  try {
    const parsed = JSON.parse(content) as unknown
    const subs = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { subposts?: unknown }).subposts)
      ? (parsed as { subposts: unknown[] }).subposts
      : []
    for (const sp of subs) {
      const t = (sp as { text?: unknown })?.text
      if (typeof t === 'string' && t.trim()) return t.trim()
    }
  } catch {
    /* conteúdo legado em texto puro */
    return content.trim()
  }
  return ''
}

/** Normaliza timestamp para ms (o SQLite guarda segundos nos eventos). */
export function toMs(t: number): number {
  return t < 1e12 ? t * 1000 : t
}
