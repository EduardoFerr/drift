/**
 * LensNudgeBanner — v3.1 (de-para F88/F111, design 17b).
 *
 * O convite "Conheça sua lente" virou uma das sugestões do cartão único
 * (`Suggest/SuggestionSlot`). Regra mantida (ver `Suggest/suggestions.ts`):
 * identidade com mais de 7 dias, seguindo 10 ou mais, lente desligada e
 * `lens_nudge_dismissed` falso. Manifesto §17: só convida a abrir a tela
 * da lente; nunca sugere preset.
 *
 * Não renderiza nada sozinho: duas sugestões nunca aparecem juntas, e
 * quem decide qual aparece é o cartão único. Mantido só para o import
 * existente no App até a troca por `<SuggestionSlot />`.
 */
export function LensNudgeBanner() {
  return null
}
