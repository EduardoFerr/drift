/**
 * Botões do sistema v3.1 usados nas telas de abertura, erro, primeiros
 * passos e sugestões (de-para leva 3). Medidas do design (`btn` em
 * telas.mjs): altura 48, raio 14, Inter 15/600.
 */

const BASE =
  'inline-flex min-h-12 items-center justify-center gap-2 rounded-[14px] px-3.5 font-sans text-[15px] font-semibold ' +
  'transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-drift-text focus-visible:ring-offset-2 ' +
  'focus-visible:ring-offset-drift-bg disabled:cursor-not-allowed'

export const BTN = {
  /** Preenchido com a cor do texto (ação principal). */
  ink: `${BASE} bg-drift-text text-drift-bg hover:opacity-90 disabled:opacity-40`,
  /** Contorno de linha sobre superfície (ação secundária). */
  line: `${BASE} border-[1.5px] border-drift-line bg-drift-surface text-drift-text hover:bg-drift-surf2 disabled:opacity-40`,
  /** Só texto. */
  ghost: `${BASE} text-drift-text hover:bg-drift-surf2 disabled:opacity-40`,
  /** Contorno ocre: ação que apaga dados. */
  alert: `${BASE} border-[1.5px] border-drift-warning text-drift-warning hover:bg-drift-warning/10 disabled:border-drift-line disabled:text-drift-muted`,
} as const
