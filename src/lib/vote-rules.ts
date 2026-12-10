/**
 * Pisos de voto/denúncia (ver os comentários em `ranking.ts`). Moram aqui,
 * num módulo sem dependências, para que o card (chunk de entrada) possa
 * usá-los no contador "N espalharam" (RS-02, `post-reach.ts`) sem puxar o
 * ranking inteiro para o entry. `ranking.ts` os re-exporta.
 */
export const VOTE_MIN_WEIGHT = 4
export const VOTE_MIN_ANTIQUITY_WEEKS = 2
export const REPORT_MIN_ANTIQUITY_WEEKS = 8
