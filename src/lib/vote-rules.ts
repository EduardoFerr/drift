/**
 * Pisos de voto/denúncia (ver os comentários em `ranking.ts`). Moram aqui,
 * num módulo sem dependências, para que o card (chunk de entrada) possa
 * usá-los no contador "N espalharam" (RS-02, `post-reach.ts`) sem puxar o
 * ranking inteiro para o entry. `ranking.ts` os re-exporta.
 */
export const VOTE_MIN_WEIGHT = 4
export const VOTE_MIN_ANTIQUITY_WEEKS = 2
export const REPORT_MIN_ANTIQUITY_WEEKS = 8

/**
 * O Drift desta pessoa entra no "N espalharam"? Mesma regra de
 * `ranking.ts:countsAsSupport` e de `post-reach.ts:countedSpreaderSql`
 * (peso E antiguidade mínimos), lida da linha de `users` — `antiquity` =
 * semanas desde a âncora OTS (peso − engajamento). Sem dependências para
 * caber no chunk de entrada (aviso "Drift enviado", App.tsx).
 */
export function driftCountsInReach(u: { weight: number; antiquity: number }): boolean {
  return u.weight >= VOTE_MIN_WEIGHT && u.antiquity >= VOTE_MIN_ANTIQUITY_WEEKS - 1e-9
}

/**
 * Frase para quem ainda não conta (sem número de peso, sem placar). O
 * prazo é o piso real de antiguidade (VOTE_MIN_ANTIQUITY_WEEKS = 2); o
 * peso mínimo pode pedir mais tempo, daí "algumas semanas (no mínimo 2)".
 */
export const NEW_ACCOUNT_DRIFT_NOTE =
  `Conta nova: seu Drift passa a contar em "espalharam" depois de algumas semanas com a data da conta registrada (no mínimo ${VOTE_MIN_ANTIQUITY_WEEKS}).`
