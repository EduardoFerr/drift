/**
 * Coordenação do espaço acima da barra de navegação (de-para F88/F111,
 * design 17b): um cartão por vez. O aviso de atualização (14e) usa o
 * mesmo lugar e tem prioridade — enquanto ele está na tela, nenhuma
 * sugestão aparece.
 */
import { create } from 'zustand'

interface SuggestSlotState {
  /** UpdatePrompt (14e) visível. */
  updateVisible: boolean
}

export const useSuggestSlotStore = create<SuggestSlotState>(() => ({ updateVisible: false }))

export function setUpdateVisible(v: boolean): void {
  if (useSuggestSlotStore.getState().updateVisible !== v) useSuggestSlotStore.setState({ updateVisible: v })
}
