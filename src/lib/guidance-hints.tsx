/**
 * Guidance — tipos das regras + dicas contextuais (HINT_RULES).
 *
 * Separado de `guidance.tsx` (que re-exporta tudo daqui) para que o chunk
 * de entrada carregue só o necessário para o HintChip do fim do feed; as
 * regras de onboarding ficam no chunk lazy do OnboardingOverlay. Ver o
 * cabeçalho de `guidance.tsx` para a filosofia (RFC DAOP-001).
 */
import type { ReactNode } from 'react'
import { DriftButton } from '../components/UI/DriftButton'
import type { Capabilities } from './capabilities'

/**
 * Context injetado pelo caller (OnboardingOverlay, futuros consumers
 * de hints). Adicionar callbacks aqui conforme novas regras precisarem.
 *
 * Mantida MINIMAL — cada callback que entra aqui acopla regra ao
 * componente. Preferir capability checks (read-only) quando possível.
 */
export interface GuidanceRuleContext {
  /** Abre IdentityPanel (Backup tab). Usado por rule 'identity'. */
  onOpenIdentity: () => void
}

/**
 * Uma regra de guidance. PR1: usado pra steps de onboarding. PR2+:
 * usado também pra hints contextuais (passa por capability gates).
 */
export interface GuidanceRule {
  /** ID estável — referenciado em tests, capability checks, analytics
   * locais. NÃO mudar IDs após shipped (quebra continuity). */
  id: string
  /** Título uppercase exibido em destaque. */
  title: string
  /**
   * Body factory — recebe context com callbacks/state e retorna JSX.
   * Function (não JSX direto) permite injeção uniforme de handlers.
   * Casos sem context usam `() => <>...</>`.
   */
  body: (ctx: GuidanceRuleContext) => ReactNode
  /**
   * Capability trigger (PR2). Quando definido, regra só "aplica" se
   * retornar true pra capabilities atuais. Default (undefined) = sempre
   * aplica.
   *
   * Exemplos:
   *  - `(caps) => !caps.hasFirstPost` — hint só pra quem não postou
   *  - `(caps) => caps.hasFollow && !caps.hasFirstSpread` — hint pra
   *    quem segue alguém mas nunca drift-ou
   *
   * Para regras de onboarding (PR1), `appliesIf` é tipicamente
   * `(caps) => !caps.dismissedRuleIds.has(this.id)` — só mostra se
   * user não dispensou. Caller pode adicionar lógica mais sofisticada.
   *
   * Função pura (sem side effects) — testável + safe pra chamar várias
   * vezes em render.
   */
  appliesIf?: (caps: Capabilities) => boolean
}

/**
 * Hints contextuais (Phase 2 PR3 — 2026-05-20).
 *
 * Diferença vs ONBOARDING_RULES: hints NÃO viram steps da overlay
 * inicial. Renderizam ambient via HintChip em pontos estratégicos da
 * UI onde a capability gap é relevante (post-action, not pre-action).
 *
 * Filosofia (Ted/Lily): nag <-> contextual. Onboarding cobre quem nunca
 * usou. Hints cobrem quem usou parcialmente — adquiriu uma capability
 * (ex.: primeiro post) sem adquirir a complementar (backup).
 *
 * Conservative roll-out: começa com 1 hint. Mais hints só após
 * telemetria local (capabilities_dismissed count) sugerir que user não
 * está achando-os intrusivos.
 *
 * Cada hint TEM dismiss explícito (HintChip × button) que persiste em
 * `capabilities_dismissed` bag — uma vez dispensado, nunca volta.
 */
export const HINT_RULES: readonly GuidanceRule[] = [
  // Removida 2026-05-28 (bug #2 excesso de hints no boot): a regra
  // 'tab-dots-meaning' renderizava um HintChip permanente no topo do
  // feed que nunca sumia (sem auto-dismiss) — ruído puro. Os dots têm
  // aria-label nas abas; legenda ambient fixa não se justificava.
  {
    id: 'backup-after-post',
    title: 'faça backup do nsec',
    body: ({ onOpenIdentity }) => (
      <>
        <p>
          Você já publicou. Se perder este dispositivo sem backup do{' '}
          <code className="text-drift-accent">nsec1…</code>, perde a
          identidade — e ninguém (nem o fundador) consegue recuperar.
        </p>
        <p className="text-drift-muted">
          Backup leva ~30 segundos. Manifesto §3 (dispositivo é
          descartável; identidade não).
        </p>
        <DriftButton
          variant="ghost"
          size="md"
          onClick={onOpenIdentity}
          className="mt-1"
        >
          fazer backup agora →
        </DriftButton>
      </>
    ),
    // Trigger forte: user já tem skin in the game (1+ post) mas nenhum
    // export de nsec registrado. Antes do primeiro post, onboarding step
    // 'identity' já cobre — duplicar nag seria intrusivo. hasBackup é
    // proxy razoável (reveal/copy/download log; Satoshi guard [b76245b]).
    appliesIf: (caps) => caps.hasFirstPost && !caps.hasBackup,
  },
  // Removida 2026-05-28 (bug #2 excesso de hints no boot): a regra
  // 'carto-tile-sovereignty' renderizava um HintChip ambient no topo do
  // mapa, redundante com o footer attribution (que já disclosa "tiles
  // externos" + tooltip apontando Configurações ▸ Mapa). Obrigação legal
  // + awareness §17/§28 ficam cobertos pelo rodapé sem chip extra.
  //
  // Removida 2026-05-28 (V-1, Satoshi sweep): a regra 'mini-map-close'
  // renderizava um HintChip no mini-map embedded (PostViewer) top-right,
  // colidindo ilegível com os 3 action buttons (⋮/💬/🗺). O botão 🗺 já é
  // toggle auto-explicativo (aria-pressed + aria-label "fechar mapa de
  // spread"); chip flutuante era ruído sobreposto — reincidência do bug #2.
] as const

/**
 * Lookup helper para hints contextuais (PR3). Returns rule ou undefined.
 */
export function getHintRule(id: string): GuidanceRule | undefined {
  return HINT_RULES.find((r) => r.id === id)
}
