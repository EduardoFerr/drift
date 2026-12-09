/**
 * Rodada 2 · D4: modo do card. Na prévia do compositor o card é o mesmo
 * componente do feed, mas nada publica nem navega: Drift, Sink, Conversa,
 * menu, segurar, autor e pílula de alcance ficam inertes. O carrossel de
 * partes continua funcionando.
 */
import { createContext, useContext } from 'react'

export interface CardMode {
  preview: boolean
}

export const CardModeContext = createContext<CardMode>({ preview: false })

export function useCardMode(): CardMode {
  return useContext(CardModeContext)
}
