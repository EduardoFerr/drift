/**
 * Cores e desenho no tempo da malha (arcos) do Mapa v3.1 — puro (§7).
 *
 * Adaptado de src/lib/trust/map-color.ts + helpers do SpreadMap antigo
 * (removidos em f88bee5). WebGL não lê variáveis CSS, então as cores vêm
 * aqui como RGBA literais, tiradas dos temas escuro e claro (themes.css):
 * tinta (--drift-text) para arcos e pontos, vermelho (--drift-red) para a
 * origem.
 *
 * O desenho segue a barra de tempo (MapTimeline): cada arco tem `t` ∈ [0,1]
 * (quando aconteceu dentro da janela). Com o cursor em `p`:
 *   - p < t           → o arco ainda não existe;
 *   - t ≤ p < t+DRAW  → o arco cresce da origem até o destino;
 *   - p ≥ t+DRAW      → arco completo, que esmaece aos poucos (não some).
 * Com "reduzir movimento", tudo aparece completo e parado.
 */

export type RGBA = [number, number, number, number]
type RGB = [number, number, number]

export interface MapPalette {
  ink: RGB
  origin: RGB
  /** Contorno dos pontos (cor do fundo do mapa). */
  ring: RGB
}

const DARK: MapPalette = { ink: [245, 244, 240], origin: [255, 75, 51], ring: [14, 14, 14] }
const LIGHT: MapPalette = { ink: [14, 14, 14], origin: [229, 52, 29], ring: [244, 243, 239] }

export function mapPalette(dark: boolean): MapPalette {
  return dark ? DARK : LIGHT
}

/** Fração da barra que um arco leva para chegar ao destino. */
export const DRAW_FRAC = 0.08
/** Depois de chegar, quanto da barra leva para assentar (esmaecer). */
export const FADE_WINDOW = 0.5
/** Piso do esmaecimento: arco velho continua visível. */
export const MIN_RECENCY = 0.35

export interface TimedArc {
  from: [number, number]
  to: [number, number]
  /** Momento do arco, fração [0,1] da janela. */
  t: number
  /** Quantos Drifts o arco junta (mesmo par de lugares). */
  count: number
  key: string
  /** Só conta nova: linha fina e clara, sem halo. */
  faint?: boolean
}

export interface DrawArc extends TimedArc {
  /** (0,1]: quanto do caminho já foi desenhado. */
  draw: number
  /** Ponta atual do arco (= `to` quando completo). */
  tip: [number, number]
  /** [MIN_RECENCY,1]: arcos recentes mais fortes. */
  recency: number
}

function easeOut(k: number): number {
  return 1 - Math.pow(1 - k, 3)
}

/**
 * Arcos visíveis com o cursor em `p`. Arco ainda não disparado sai da
 * lista. `reduced` → todos completos e com força total.
 */
export function buildVisSegs(arcs: readonly TimedArc[], p: number, reduced: boolean): DrawArc[] {
  const out: DrawArc[] = []
  for (const a of arcs) {
    if (reduced) {
      out.push({ ...a, draw: 1, tip: a.to, recency: 1 })
      continue
    }
    if (p + 1e-9 < a.t) continue
    const draw = a.t >= 1 || DRAW_FRAC <= 0 ? 1 : Math.min(1, Math.max(1e-3, (p - a.t) / DRAW_FRAC))
    // Cursor no fim da barra: tudo já chegou (estado final, igual ao reduzido).
    const full = p >= 1 ? 1 : draw
    const e = easeOut(full)
    const tip: [number, number] = full >= 1 ? a.to : [a.from[0] + (a.to[0] - a.from[0]) * e, a.from[1] + (a.to[1] - a.from[1]) * e]
    const age = p - a.t - DRAW_FRAC
    const recency = p >= 1 ? 1 : age <= 0 ? 1 : Math.max(MIN_RECENCY, 1 - age / FADE_WINDOW)
    out.push({ ...a, draw: full, tip, recency })
  }
  return out
}

/** Muitos arcos somam brilho demais: o halo encolhe com a densidade. */
export function glowDensityFactor(visibleCount: number): number {
  const FULL = 200
  if (!Number.isFinite(visibleCount) || visibleCount <= FULL) return 1
  return Math.max(0.12, FULL / visibleCount)
}

/** Cor do corpo do arco numa ponta. Origem mais forte que o destino. */
export function arcColor(pal: MapPalette, d: Pick<DrawArc, 'draw' | 'recency' | 'faint'>, end: 'source' | 'target'): RGBA {
  const drawing = d.draw < 1
  const base = drawing ? 245 : 190
  const endFactor = end === 'source' ? 1 : 0.6
  return [...pal.ink, Math.round(base * endFactor * d.recency * (d.faint ? FAINT_ALPHA : 1))] as RGBA
}

/** Conta nova (de-para 2026-12-11): a linha sai a 35% da força normal. */
export const FAINT_ALPHA = 0.35

/** Halo largo e fraco atrás do arco. */
export function glowColor(pal: MapPalette, d: Pick<DrawArc, 'draw' | 'recency'>, density = 1): RGBA {
  const base = d.draw < 1 ? 70 : 38
  return [...pal.ink, Math.round(base * d.recency * density)] as RGBA
}
