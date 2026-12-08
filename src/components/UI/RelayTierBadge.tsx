/**
 * RelayTierBadge — etiqueta do nível de moderação de um relay.
 *
 * Manifesto §17 adendo: o operador do relay é autoridade independente.
 * O drift mostra o nível de cada relay para quem escolhe os relays
 * decidir sabendo; transparência > opacidade.
 *
 * v3.1 (telas 10a e 17f): 7 níveis com nome em português simples, todos
 * na mesma pílula neutra (fundo surf2). A cor não carrega o nível: o
 * texto carrega (o verde da rede é só o ponto "funcionando" de 10a).
 * Os 6 primeiros espelham `RelayPolicy` (config/relays-directory.ts);
 * o sétimo é `unknown` (NIP-11 sem `drift_policy`).
 */

import type { RelayPolicy } from '../../config/relays-directory'

export type RelayTier = RelayPolicy | 'unknown'

interface RelayTierBadgeProps {
  tier: RelayTier
  /** Compacto para listas densas; padrão = sm. */
  size?: 'xs' | 'sm'
}

export interface TierLevel {
  tier: RelayTier
  /** Nome curto, como aparece na pílula. */
  label: string
  /** O que o nível significa (folha 17f). */
  meaning: string
}

/**
 * Os 7 níveis, na ordem da folha "O que cada nível significa" (17f).
 * Fonte única dos textos: a pílula e a folha leem daqui.
 */
export const TIER_LEVELS: readonly TierLevel[] = [
  {
    tier: 'manual-spam-only',
    label: 'Só antispam',
    meaning: 'Limite técnico contra spam em massa. Nada é lido por máquina.',
  },
  { tier: 'unmoderated', label: 'Livre', meaning: 'O relay não recusa conteúdo.' },
  {
    tier: 'manual-human',
    label: 'Manual',
    meaning: 'Uma pessoa revisa denúncias. Comum em relays de comunidade.',
  },
  {
    tier: 'ai-assisted-opt-in',
    label: 'IA assistida',
    meaning: 'Um robô marca posts com etiquetas; nada é recusado por ele.',
  },
  {
    tier: 'ai-automated',
    label: 'IA automática',
    meaning:
      'Um classificador recusa posts no servidor. Só entra se você adicionar, e o relay precisa publicar a regra.',
  },
  { tier: 'private', label: 'Privado', meaning: 'Só membros entram.' },
  {
    tier: 'unknown',
    label: 'Não declarada',
    meaning: 'O relay não diz o que filtra; você assume o risco.',
  },
] as const

const BY_TIER = new Map(TIER_LEVELS.map((l) => [l.tier, l]))

export function tierLevel(tier: RelayTier): TierLevel {
  return BY_TIER.get(tier) ?? (BY_TIER.get('unknown') as TierLevel)
}

/** Níveis em que o relay modera conteúdo (aviso de 10a). */
export function isModeratedTier(tier: RelayTier): boolean {
  return (
    tier === 'manual-human' ||
    tier === 'ai-assisted-opt-in' ||
    tier === 'ai-automated' ||
    tier === 'private'
  )
}

export function RelayTierBadge({ tier, size = 'sm' }: RelayTierBadgeProps) {
  const lvl = tierLevel(tier)
  const sizeCls = size === 'xs' ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-[3px] text-[11px]'
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-lg bg-drift-surf2 font-sans font-semibold text-drift-body ${sizeCls}`}
      aria-label={`moderação do relay: ${lvl.label}. ${lvl.meaning}`}
      title={lvl.meaning}
    >
      {lvl.label}
    </span>
  )
}

/**
 * Deriva o nível a partir de:
 *  - `policy` declarada no diretório curado (autoritativo);
 *  - `drift_policy` do NIP-11 (declarada pelo operador).
 *
 * Sem nenhum dos dois, `unknown` ("Não declarada").
 */
export function deriveRelayTier(input: {
  curatedPolicy?: RelayPolicy
  driftPolicy?: { classifiers?: string[]; rejects?: string[] }
}): RelayTier {
  if (input.curatedPolicy) return input.curatedPolicy
  if (input.driftPolicy?.classifiers?.length) {
    return input.driftPolicy.rejects?.length ? 'ai-automated' : 'ai-assisted-opt-in'
  }
  return 'unknown'
}
