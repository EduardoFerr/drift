/**
 * Textos da Lente (v3.1 · 16a e a linha "Lente" de Ajustes 09).
 *
 * Arquivo separado (sem React) para Ajustes mostrar o resumo sem puxar
 * o chunk da tela da Lente. O texto descreve o efeito, não um adjetivo.
 */

/** Pontos do controle: 0, 50 e 100%. */
export const LENS_STOPS = [0, 0.5, 1] as const

/** Rótulo do efeito para a força 0..1 da lente "Quem você segue". */
export function lensLabel(strength: number): string {
  if (strength < 0.05) return 'Ordem pública'
  if (strength < 0.34) return 'Levemente prioriza quem você segue'
  if (strength < 0.67) return 'Prioriza quem você segue'
  if (strength < 0.95) return 'Prioriza forte quem você segue'
  return 'Quase só sua rede'
}

/** Explicação concreta do efeito. */
export function lensHelper(strength: number): string {
  if (strength < 0.05) {
    return 'O feed segue a ordem pública: a mesma em qualquer app do drift, pelos drifts, sinks e idade dos posts.'
  }
  if (strength < 0.34) {
    return 'Posts de quem você segue, e de quem eles espalham, sobem um pouco. O resto do feed quase não muda.'
  }
  if (strength < 0.67) {
    return 'Sua rede pesa bastante. Vozes de fora continuam aparecendo, com menos frequência.'
  }
  if (strength < 0.95) {
    return 'O feed gira em torno de quem você segue. Posts de fora ficam raros.'
  }
  return 'Quase só quem você segue e o entorno próximo. Vozes novas quase não chegam.'
}

/** Resumo da linha "Lente" em Ajustes. */
export function lensSummary(activeId: string, strength: number): string {
  if (activeId === 'chronological') return 'Mais recentes primeiro'
  if (strength < 0.05) return 'Ordem pública'
  return `${lensLabel(strength)} · ${Math.round(strength * 100)}%`
}
