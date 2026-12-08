/**
 * Barra de navegação v3.1: Início, Mapa, Novo, Atividade, Perfil.
 * Mapa, Atividade e Perfil são seções: abrir uma fecha o que estiver
 * aberto (não empilha seção sobre seção) e a barra continua visível.
 */
import { clearLayers, pushLayer, type LayerDef } from './layer-stack'

export const NAV_SECTIONS = ['map', 'activity', 'profile'] as const
export type NavSection = (typeof NAV_SECTIONS)[number] | 'home'

/** Seção ativa a partir da pilha de camadas (a de baixo manda). */
export function activeSection(layers: readonly { id: string }[]): NavSection {
  const root = layers[0]?.id
  return (NAV_SECTIONS as readonly string[]).includes(root ?? '') ? (root as NavSection) : 'home'
}

/** Abre uma seção como raiz da pilha. */
export function openSection(def: LayerDef & { id: (typeof NAV_SECTIONS)[number] }): void {
  clearLayers()
  pushLayer(def)
}

/** Volta ao feed. Retorna true se já estava no feed (sem camadas). */
export function goHome(layerCount: number): boolean {
  if (layerCount === 0) return true
  clearLayers()
  return false
}
