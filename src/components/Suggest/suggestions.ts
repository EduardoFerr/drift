/**
 * Condições das sugestões do cartão único (de-para F88/F111, design 17b).
 * As regras são as mesmas dos banners antigos — só a apresentação mudou:
 *
 * - Instalar: `useInstallPrompt().available` (não instalado, não
 *   dispensado, e o navegador tem algum jeito de instalar).
 * - Descobrir relays (antigo DiscoverNudgeBanner): identidade com mais de
 *   7 dias e `discover_nudge_dismissed` falso.
 * - Lente (antigo LensNudgeBanner): identidade com mais de 7 dias,
 *   seguindo 10 ou mais, lente desligada e `lens_nudge_dismissed` falso.
 *
 * "Depois" esconde de vez (preferência persistida). Prioridade quando mais
 * de uma vale: instalar → relays → lente. Só uma aparece por vez.
 */
import { useBootStore } from '../../lib/bootstrap'
import { setPref, usePrefsStore } from '../../lib/prefs'
import { useFollowsStore } from '../../lib/follows'
import { useLensStore } from '../../lib/trust-lens'
import { scaledMs } from '../../config/time-scale'

/** 7 dias do app (escala em config/time-scale.ts; 1 em produção). */
export const SEVEN_DAYS_MS = scaledMs(7 * 24 * 60 * 60 * 1000)
export const LENS_MIN_FOLLOWS = 10

export type SuggestionKind = 'install' | 'discover' | 'lens'

export interface SuggestionInputs {
  installAvailable: boolean
  identityCreatedAt: number | null
  now: number
  discoverDismissed: boolean
  lensDismissed: boolean
  followsCount: number
  lensStrength: number
}

export function discoverApplies(i: SuggestionInputs): boolean {
  if (i.identityCreatedAt === null || i.discoverDismissed) return false
  return i.now - i.identityCreatedAt > SEVEN_DAYS_MS
}

export function lensApplies(i: SuggestionInputs): boolean {
  if (i.identityCreatedAt === null || i.lensDismissed || i.lensStrength > 0) return false
  if (i.followsCount < LENS_MIN_FOLLOWS) return false
  return i.now - i.identityCreatedAt > SEVEN_DAYS_MS
}

/** A única sugestão a mostrar agora (ou nenhuma). */
export function pickSuggestion(i: SuggestionInputs): SuggestionKind | null {
  if (i.installAvailable) return 'install'
  if (discoverApplies(i)) return 'discover'
  if (lensApplies(i)) return 'lens'
  return null
}

/** Lê das stores tudo o que `pickSuggestion` precisa (menos instalar). */
export function useSuggestionInputs(installAvailable: boolean): SuggestionInputs {
  const identity = useBootStore((s) => s.identity)
  const discoverDismissed = usePrefsStore((s) => s.discover_nudge_dismissed)
  const lensDismissed = usePrefsStore((s) => s.lens_nudge_dismissed)
  const followsCount = useFollowsStore((s) => s.following.size)
  const lensStrength = useLensStore((s) => s.strength)
  return {
    installAvailable,
    identityCreatedAt: identity?.createdAt ?? null,
    now: Date.now(),
    discoverDismissed,
    lensDismissed,
    followsCount,
    lensStrength,
  }
}

export async function dismissDiscover(): Promise<void> {
  usePrefsStore.setState({ discover_nudge_dismissed: true })
  await setPref('discover_nudge_dismissed', true)
}

export async function dismissLens(): Promise<void> {
  usePrefsStore.setState({ lens_nudge_dismissed: true })
  await setPref('lens_nudge_dismissed', true)
}
