/**
 * DiscoverNudgeBanner — v3.1 (de-para F88/F111, design 17b).
 *
 * O banner "Descubra outros relays" virou uma das sugestões do cartão
 * único (`Suggest/SuggestionSlot`), junto com instalar e a lente. Regra
 * mantida: identidade com mais de 7 dias e `discover_nudge_dismissed`
 * falso; "Depois" grava a preferência e esconde de vez; "Descobrir" abre
 * DiscoverRelaysCard. Ver `Suggest/suggestions.ts`.
 *
 * Este nome continua exportado para compatibilidade: renderiza o cartão
 * único (no máximo uma sugestão por vez). O destino é o App renderizar
 * `<SuggestionSlot install={installPrompt} />` direto.
 */
import { SuggestionSlot } from '../Suggest/SuggestionSlot'

export function DiscoverNudgeBanner() {
  return <SuggestionSlot />
}
