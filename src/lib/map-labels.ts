/**
 * Nomes dos lugares no Mapa v3.1 sem sobreposição (rodada 2, item 7).
 *
 * Puro: recebe os pontos já projetados (px) e devolve onde escrever cada
 * nome. Quem não couber fica sem nome no mapa — mas continua na Lista
 * ("Ver como lista"), e o aria-label do mapa diz quantos ficaram sem nome.
 *
 * Medida do texto: Inter 600 12px com contorno (stroke) de 4px. Cada letra
 * ocupa ~7,4px e o contorno soma ~8px à largura; na altura, o texto vai de
 * 15px acima a 6px abaixo da linha de base. Com a base em y+4 (nome ao
 * lado do ponto), a caixa fica de y−11 a y+10. A conta antiga (6,6px por
 * letra, y−9..y+7) subestimava nomes longos ("Distrito Federal") e deixava
 * nomes encostarem.
 */

export type LabelBox = [x0: number, y0: number, x1: number, y1: number]
export type LabelAnchor = 'start' | 'end' | 'middle'

export interface LabelPoint {
  key: string
  label: string
  /** Centro do ponto (px). */
  x: number
  y: number
  /** Raio do maior círculo desenhado do ponto (halo incluso), px. */
  r: number
  /** Origem do post: ganha nome primeiro. */
  isOrigin?: boolean
  /** Peso para a ordem (mais posts/pessoas primeiro). */
  weight: number
}

export interface PlacedLabel {
  /** Posição do <text> (x, y = linha de base) e âncora. */
  x: number
  y: number
  anchor: LabelAnchor
  box: LabelBox
  side: 'direita' | 'esquerda' | 'acima' | 'abaixo' | 'acima à direita' | 'acima à esquerda' | 'abaixo à direita' | 'abaixo à esquerda'
}

export const LABEL_CHAR_PX = 7.4
export const LABEL_STROKE_PX = 8
/** Da linha de base até o topo / até o pé da caixa. */
export const LABEL_ASCENT = 15
export const LABEL_DESCENT = 6
/** Folga entre o círculo do ponto e a caixa do nome. */
const GAP = 3

export function labelWidth(text: string): number {
  return text.length * LABEL_CHAR_PX + LABEL_STROKE_PX
}

export function boxesOverlap(a: LabelBox, b: LabelBox): boolean {
  return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
}

export function circleHitsBox(cx: number, cy: number, r: number, b: LabelBox): boolean {
  const nx = Math.max(b[0], Math.min(cx, b[2]))
  const ny = Math.max(b[1], Math.min(cy, b[3]))
  return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r
}

/**
 * As tentativas, nesta ordem: direita, esquerda, acima, abaixo; depois as
 * diagonais (acima/abaixo, alinhado pela borda do ponto), que salvam os
 * nomes longos em regiões cheias (ex.: "São Paulo (estado)" entre MG, RJ e
 * Curitiba).
 */
export function labelCandidates(p: LabelPoint): PlacedLabel[] {
  const w = labelWidth(p.label)
  const h = LABEL_ASCENT + LABEL_DESCENT
  const pad = LABEL_STROKE_PX / 2
  // Ao lado: base em y+4 → caixa y−11..y+10.
  const sideBase = p.y + 4
  const right = p.x + p.r + GAP
  const left = p.x - p.r - GAP
  const aboveBottom = p.y - p.r - GAP
  const belowTop = p.y + p.r + GAP
  return [
    { side: 'direita', anchor: 'start', x: right + pad, y: sideBase, box: [right, sideBase - LABEL_ASCENT, right + w, sideBase + LABEL_DESCENT] },
    { side: 'esquerda', anchor: 'end', x: left - pad, y: sideBase, box: [left - w, sideBase - LABEL_ASCENT, left, sideBase + LABEL_DESCENT] },
    { side: 'acima', anchor: 'middle', x: p.x, y: aboveBottom - LABEL_DESCENT, box: [p.x - w / 2, aboveBottom - h, p.x + w / 2, aboveBottom] },
    { side: 'abaixo', anchor: 'middle', x: p.x, y: belowTop + LABEL_ASCENT, box: [p.x - w / 2, belowTop, p.x + w / 2, belowTop + h] },
    { side: 'acima à direita', anchor: 'start', x: p.x + pad, y: aboveBottom - LABEL_DESCENT, box: [p.x, aboveBottom - h, p.x + w, aboveBottom] },
    { side: 'acima à esquerda', anchor: 'end', x: p.x - pad, y: aboveBottom - LABEL_DESCENT, box: [p.x - w, aboveBottom - h, p.x, aboveBottom] },
    { side: 'abaixo à direita', anchor: 'start', x: p.x + pad, y: belowTop + LABEL_ASCENT, box: [p.x, belowTop, p.x + w, belowTop + h] },
    { side: 'abaixo à esquerda', anchor: 'end', x: p.x - pad, y: belowTop + LABEL_ASCENT, box: [p.x - w, belowTop, p.x, belowTop + h] },
  ]
}

/**
 * Onde escrever cada nome. Ordem: origem primeiro, depois os de mais peso
 * (desempate pela chave, para ser determinístico). Para cada um, a primeira
 * tentativa que (1) cabe dentro do mapa, (2) não encosta em nome já posto
 * e (3) não encosta no círculo (halo incluso) de nenhum OUTRO ponto.
 */
export function placeMapLabels(
  points: readonly LabelPoint[],
  bounds: { width: number; height: number; margin?: number },
): Map<string, PlacedLabel> {
  const m = bounds.margin ?? 2
  // Tentativas que cabem no mapa e não encostam em ponto nenhum (não
  // dependem da ordem). Entre pontos de mesmo peso, quem tem MENOS opções
  // escolhe antes — senão um vizinho com folga ocupa o único lugar dele.
  const free = new Map<LabelPoint, PlacedLabel[]>()
  for (const p of points) {
    free.set(p, labelCandidates(p).filter(({ box: b }) =>
      b[0] >= m && b[1] >= m && b[2] <= bounds.width - m && b[3] <= bounds.height - m &&
      !points.some((o) => o !== p && o.key !== p.key && circleHitsBox(o.x, o.y, o.r + 1, b)),
    ))
  }
  const order = [...points].sort((a, b) =>
    a.isOrigin !== b.isOrigin
      ? (a.isOrigin ? -1 : 1)
      : b.weight - a.weight || free.get(a)!.length - free.get(b)!.length || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  )
  const out = new Map<string, PlacedLabel>()
  const owner = new Map<string, LabelPoint>()
  const clashes = (box: LabelBox, except?: string) =>
    [...out.entries()].filter(([k, l]) => k !== except && boxesOverlap(l.box, box)).map(([k]) => k)
  for (const p of order) {
    const c = free.get(p)!.find(({ box }) => clashes(box).length === 0)
    if (c) {
      out.set(p.key, c)
      owner.set(p.key, p)
      continue
    }
    // Conserto de um passo: se um único nome já posto atrapalha, tenta
    // movê-lo para outra posição livre dele e escreve os dois.
    repair: for (const cand of free.get(p)!) {
      const blockers = clashes(cand.box)
      if (blockers.length !== 1) continue
      const qKey = blockers[0]!
      const q = owner.get(qKey)!
      for (const alt of free.get(q)!) {
        if (alt === out.get(qKey) || boxesOverlap(alt.box, cand.box) || clashes(alt.box, qKey).length) continue
        out.set(qKey, alt)
        out.set(p.key, cand)
        owner.set(p.key, p)
        break repair
      }
    }
  }
  return out
}

/** Frase para o aria-label do mapa: quantos lugares ficaram sem nome. */
export function unlabeledNote(n: number): string {
  if (n <= 0) return ''
  return `${n} ${n === 1 ? 'lugar' : 'lugares'} sem nome no mapa; todos estão em "Ver como lista".`
}
