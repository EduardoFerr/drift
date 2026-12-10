/**
 * De quem cada pessoa pegou o post — estimativa por tempo e lugar.
 *
 * O evento de Drift só diz QUAL post foi espalhado, nunca "vi através de
 * quem" (registrar isso vazaria o grafo de atenção). A malha mostra uma
 * árvore ESTIMADA: cada pessoa liga à predecessora mais provável entre
 * TODAS as que já tinham o post antes dela (a origem e quem espalhou),
 * pelo menor custo `0,5·Δtempo + 0,5·distância` (normalizados). Assim a
 * corrente aparece: origem → A → B → C…, e não uma estrela saindo sempre
 * da origem. Empate: a mais antiga. Pura e determinística.
 *
 * Mesma regra do mapa antigo (cascade.ts, 2026-05-30), agora compartilhada
 * pelo Caminho/"Este post" (post-path) e pela malha Global/Sua rede
 * (map-view).
 */

import { approxKm } from './map-places'

export interface CascadeNodeInput {
  /** unix s. */
  at: number
  loc: { lat: number; lng: number } | null
}

export interface CascadeScale { tSpan: number; maxD: number }

/** Escala de tempo e distância de um conjunto de nós (para normalizar). */
export function cascadeScale(nodes: readonly CascadeNodeInput[]): CascadeScale {
  let tMin = Infinity
  let tMax = -Infinity
  const located: Array<{ lat: number; lng: number }> = []
  for (const n of nodes) {
    tMin = Math.min(tMin, n.at)
    tMax = Math.max(tMax, n.at)
    if (n.loc) located.push(n.loc)
  }
  let maxD = 1e-9
  for (let i = 0; i < located.length; i++) {
    for (let j = 0; j < i; j++) {
      const d = approxKm(located[i]!.lat, located[i]!.lng, located[j]!.lat, located[j]!.lng)
      if (d > maxD) maxD = d
    }
  }
  return { tSpan: Math.max(1, tMax - tMin), maxD }
}

/**
 * Índice da predecessora mais provável de `nodes[i]` entre `nodes[0..i-1]`
 * que têm local e chegaram até o horário dela. `nodes[0]` é a origem.
 * Sem local no filho, ou sem candidata, devolve 0 (a origem: o único
 * vínculo que o evento afirma).
 */
export function nearestPredecessor(
  nodes: readonly CascadeNodeInput[],
  i: number,
  scale: CascadeScale,
  eligible: (j: number) => boolean = () => true,
): number {
  const child = nodes[i]
  if (!child?.loc) return 0
  let best = 0
  let bestCost = Infinity
  for (let j = 0; j < i; j++) {
    const p = nodes[j]!
    if (!p.loc || p.at > child.at || !eligible(j)) continue
    const tGap = (child.at - p.at) / scale.tSpan
    const d = approxKm(child.loc.lat, child.loc.lng, p.loc.lat, p.loc.lng) / scale.maxD
    const cost = 0.5 * tGap + 0.5 * d
    if (cost < bestCost - 1e-12) { bestCost = cost; best = j }
  }
  return best
}
